import { describe, expect, it } from "vitest";
import { isTestSecretKey, keyLast4, parsePaystackKey } from "./keys.js";

const BODY = "0123456789abcdef0123456789abcdef01234567";

describe("parsePaystackKey", () => {
  it.each([
    [`sk_test_${BODY}`, "secret", "test"],
    [`sk_live_${BODY}`, "secret", "live"],
    [`pk_test_${BODY}`, "public", "test"],
    [`pk_live_${BODY}`, "public", "live"],
  ] as const)("parses %s", (key, kind, mode) => {
    expect(parsePaystackKey(key)).toEqual({ kind, mode, key });
  });

  it("ignores surrounding whitespace from copy and paste", () => {
    expect(parsePaystackKey(`  sk_test_${BODY}\n`)?.key).toBe(`sk_test_${BODY}`);
  });

  it.each([
    ["empty", ""],
    ["unknown prefix", `ak_test_${BODY}`],
    ["unknown mode", `sk_demo_${BODY}`],
    ["truncated body", "sk_test_0123456789"],
    ["quoted", `"sk_test_${BODY}"`],
    ["inner whitespace", `sk_test_${BODY.slice(0, 20)} ${BODY.slice(20)}`],
    ["upper-case prefix", `SK_TEST_${BODY}`],
    ["symbols in body", `sk_test_${BODY}!`],
  ])("rejects %s", (_label, key) => {
    expect(parsePaystackKey(key)).toBeNull();
  });
});

describe("isTestSecretKey", () => {
  it("accepts only test-mode secret keys", () => {
    expect(isTestSecretKey(`sk_test_${BODY}`)).toBe(true);
    expect(isTestSecretKey(`sk_live_${BODY}`)).toBe(false);
    expect(isTestSecretKey(`pk_test_${BODY}`)).toBe(false);
    expect(isTestSecretKey("not a key")).toBe(false);
  });
});

describe("keyLast4", () => {
  it("returns the last four characters", () => {
    expect(keyLast4(`sk_test_${BODY}`)).toBe("4567");
  });

  it("returns nothing for strings too short to be keys", () => {
    expect(keyLast4("abc")).toBe("");
  });
});
