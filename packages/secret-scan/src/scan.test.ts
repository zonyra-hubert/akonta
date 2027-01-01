import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ALLOW_MARKER, isForbiddenPath, isPlaceholderKeyBody } from "./rules.js";
import { MAX_SCANNED_BYTES, formatFindings, redact, scanFiles, scanText } from "./scan.js";

/*
 * Every realistic-looking secret below is generated at run time, so this file never holds one
 * and the scanner, run over the repo, does not flag its own tests.
 */
const hex = (length: number) => randomBytes(length).toString("hex").slice(0, length);
const alnum = (length: number) =>
  Array.from(randomBytes(length), (byte) => "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"[byte % 62]).join(
    "",
  );
const paystackKey = (mode: "live" | "test") => `sk_${mode}_${hex(40)}`;

describe("scanText", () => {
  it("finds a Paystack secret key, live or test, with its position", () => {
    const key = paystackKey("live");
    const [finding, ...rest] = scanText("apps/api/src/x.ts", `const a = 1;\nconst key = "${key}";`);
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({ path: "apps/api/src/x.ts", line: 2, column: 14, ruleId: "paystack-secret-key" });
    expect(scanText("x", paystackKey("test"))).toHaveLength(1);
  });

  it("finds every other kind of credential it knows", () => {
    const samples: Record<string, string> = {
      "anthropic-api-key": `sk-ant-api03-${alnum(90)}`,
      "private-key": ["-----BEGIN", "PRIVATE KEY-----"].join(" "),
      "github-token": `ghp_${alnum(36)}`,
      "aws-access-key-id": `AKIA${alnum(16).toUpperCase().replace(/[^A-Z0-9]/g, "Q")}`,
      "npm-token": `npm_${alnum(36)}`,
      "slack-token": `xoxb-${alnum(24)}`,
    };
    for (const [ruleId, sample] of Object.entries(samples)) {
      expect(scanText("f", `value: ${sample}`).map((finding) => finding.ruleId), ruleId).toEqual([ruleId]);
    }
  });

  it("finds two secrets on one line", () => {
    expect(scanText("f", `${paystackKey("test")} ${paystackKey("live")}`)).toHaveLength(2);
  });

  it("lets the fixtures this repo's tests use through", () => {
    const fixtures = [
      `sk_test_${"0123456789abcdef".repeat(3).slice(0, 40)}`,
      `sk_test_${"fedcba9876543210".repeat(3).slice(0, 40)}`,
      `sk_test_${"a".repeat(40)}`,
      `sk_test_${"0".repeat(36)}dead`,
      `sk_test_e2e${"0".repeat(37)}`,
    ];
    for (const fixture of fixtures) expect(scanText("f", fixture), fixture).toEqual([]);
  });

  it("ignores names, prefixes and truncated examples in docs", () => {
    const text = ["PAYSTACK_SECRET_KEY=", "A test key (sk_test_…) is enough", "ANTHROPIC_API_KEY must start with sk-ant-"].join("\n");
    expect(scanText(".env.example", text)).toEqual([]);
  });

  it("skips a line carrying the allow marker, and only that line", () => {
    const key = paystackKey("test");
    const text = `${key} // ${ALLOW_MARKER}\n${key}`;
    expect(scanText("f", text).map((finding) => finding.line)).toEqual([2]);
  });

  it("never puts the secret itself in a finding", () => {
    const key = paystackKey("live");
    const [finding] = scanText("f", key);
    expect(JSON.stringify(finding)).not.toContain(key.slice(8));
    expect(finding?.preview).toBe(`sk_liv… (${key.length} chars)`);
  });

  it("handles Windows line endings", () => {
    expect(scanText("f", `one\r\n${paystackKey("test")}\r\n`)[0]?.line).toBe(2);
  });
});

describe("isPlaceholderKeyBody", () => {
  it("never excuses a random key body", () => {
    for (let i = 0; i < 200; i++) expect(isPlaceholderKeyBody(hex(40))).toBe(false);
  });

  it("recognises runs of hex digits in order, from any starting digit", () => {
    expect(isPlaceholderKeyBody("456789abcdef0123456789abcdef0123456789ab")).toBe(true);
    expect(isPlaceholderKeyBody("0123456789abcdef0123456789abcdef01234568")).toBe(false);
  });
});

describe("isForbiddenPath", () => {
  it.each([".env", "apps/web/.env.local", ".env.production", "deploy/server.pem", "certs/api.key", "keys/id_ed25519", "a.p12"])(
    "flags %s",
    (path) => expect(isForbiddenPath(path)).toBe(true),
  );

  it.each([".env.example", "packages/paystack/src/keys.ts", "docs/env.md", "id_rsa.pub", "apps/api/src/.envelope.ts"])(
    "allows %s",
    (path) => expect(isForbiddenPath(path)).toBe(false),
  );
});

describe("scanFiles", () => {
  const files: Record<string, Buffer> = {
    "src/ok.ts": Buffer.from("export const x = 1;\n"),
    "src/leak.ts": Buffer.from(`export const key = "${paystackKey("live")}";\n`),
    "assets/logo.png": Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0]), Buffer.from(paystackKey("live"))]),
    "pnpm-lock.yaml": Buffer.from(`${paystackKey("test")}\n${"x".repeat(MAX_SCANNED_BYTES)}`),
  };
  const read = async (path: string) => files[path] ?? Buffer.alloc(0);

  it("reports text files with secrets and skips binaries and oversized files", async () => {
    const findings = await scanFiles(Object.keys(files), read);
    expect(findings.map((finding) => finding.path)).toEqual(["src/leak.ts"]);
  });

  it("reports a secrets file by name without reading it", async () => {
    const opened: string[] = [];
    const findings = await scanFiles(["apps/api/.env"], async (path) => {
      opened.push(path);
      return Buffer.alloc(0);
    });
    expect(opened).toEqual([]);
    expect(findings).toEqual([expect.objectContaining({ path: "apps/api/.env", ruleId: "secrets-file", line: 0 })]);
  });

  it("finds nothing in a clean tree", async () => {
    expect(await scanFiles(["src/ok.ts"], read)).toEqual([]);
  });
});

describe("formatFindings", () => {
  it("prints where, which rule and what to do, one finding per block", () => {
    const text = formatFindings([
      { path: "a.ts", line: 3, column: 7, ruleId: "paystack-secret-key", description: "Roll it.", preview: redact("sk_live_x") },
      { path: ".env", line: 0, column: 0, ruleId: "secrets-file", description: "Remove it.", preview: ".env" },
    ]);
    expect(text).toBe(
      "a.ts:3:7  paystack-secret-key  sk_liv… (9 chars)\n    Roll it.\n.env  secrets-file  .env\n    Remove it.",
    );
  });
});
