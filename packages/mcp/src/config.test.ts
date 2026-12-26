import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ConfigError, DEFAULT_TIMEOUT_MS, PAYSTACK_BASE_URL, loadConfig } from "./config.js";
import { SERVER_VERSION } from "./version.js";

const TEST_KEY = "sk_test_0123456789abcdef0123456789abcdef01234567";
// Assembled at runtime so secret scanners do not mistake this made-up key for a real one.
const LIVE_KEY = ["sk", "live", "0123456789abcdef0123456789abcdef01234567"].join("_");

function configError(env: NodeJS.ProcessEnv): ConfigError {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error("expected loadConfig to throw");
}

describe("loadConfig", () => {
  it("accepts a test key with defaults for everything else", () => {
    expect(loadConfig({ PAYSTACK_SECRET_KEY: TEST_KEY })).toEqual({
      secretKey: TEST_KEY,
      mode: "test",
      baseUrl: PAYSTACK_BASE_URL,
      timeoutMs: DEFAULT_TIMEOUT_MS,
    });
  });

  it("trims whitespace pasted around the key", () => {
    expect(loadConfig({ PAYSTACK_SECRET_KEY: `  ${TEST_KEY}\n` }).secretKey).toBe(TEST_KEY);
  });

  it("requires a key, treating an empty value as missing", () => {
    for (const env of [{}, { PAYSTACK_SECRET_KEY: "" }, { PAYSTACK_SECRET_KEY: "   " }]) {
      expect(configError(env).message).toContain("PAYSTACK_SECRET_KEY is required");
    }
  });

  it("explains that a public key is the wrong one", () => {
    const error = configError({ PAYSTACK_SECRET_KEY: "pk_test_0123456789abcdef0123456789abcdef" });
    expect(error.message).toContain("public key");
  });

  it("rejects values that are not Paystack secret keys without echoing them", () => {
    const value = "not-a-key-but-maybe-a-password";
    const error = configError({ PAYSTACK_SECRET_KEY: value });
    expect(error.message).toContain("is not a Paystack secret key");
    expect(error.message).not.toContain(value);
  });

  it("refuses live keys by default without echoing the key", () => {
    const error = configError({ PAYSTACK_SECRET_KEY: LIVE_KEY });
    expect(error.message).toContain("PAYSTACK_ALLOW_LIVE");
    expect(error.message).not.toContain(LIVE_KEY);
  });

  it.each(["true", "1", "yes", "TRUE"])("allows live keys when PAYSTACK_ALLOW_LIVE=%s", (flag) => {
    expect(loadConfig({ PAYSTACK_SECRET_KEY: LIVE_KEY, PAYSTACK_ALLOW_LIVE: flag }).mode).toBe("live");
  });

  it.each(["false", "0", "no", "maybe"])("keeps refusing live keys when PAYSTACK_ALLOW_LIVE=%s", (flag) => {
    expect(() => loadConfig({ PAYSTACK_SECRET_KEY: LIVE_KEY, PAYSTACK_ALLOW_LIVE: flag })).toThrow(ConfigError);
  });

  it("accepts an https base URL and strips trailing slashes", () => {
    const config = loadConfig({ PAYSTACK_SECRET_KEY: TEST_KEY, PAYSTACK_BASE_URL: "https://stub.example.com/" });
    expect(config.baseUrl).toBe("https://stub.example.com");
  });

  it("allows plain http only for localhost", () => {
    expect(loadConfig({ PAYSTACK_SECRET_KEY: TEST_KEY, PAYSTACK_BASE_URL: "http://localhost:4010" }).baseUrl).toBe(
      "http://localhost:4010",
    );
    expect(configError({ PAYSTACK_SECRET_KEY: TEST_KEY, PAYSTACK_BASE_URL: "http://stub.example.com" }).message).toContain(
      "must use https",
    );
  });

  it("reads a timeout within 1 to 60 seconds", () => {
    expect(loadConfig({ PAYSTACK_SECRET_KEY: TEST_KEY, PAYSTACK_TIMEOUT_MS: "2500" }).timeoutMs).toBe(2_500);
    for (const value of ["999", "60001", "soon", "1.5"]) {
      expect(configError({ PAYSTACK_SECRET_KEY: TEST_KEY, PAYSTACK_TIMEOUT_MS: value }).message).toContain(
        "PAYSTACK_TIMEOUT_MS",
      );
    }
  });

  it("reports every problem at once", () => {
    const error = configError({ PAYSTACK_BASE_URL: "ftp://example.com", PAYSTACK_TIMEOUT_MS: "1" });
    expect(error.message).toContain("PAYSTACK_SECRET_KEY");
    expect(error.message).toContain("PAYSTACK_BASE_URL");
    expect(error.message).toContain("PAYSTACK_TIMEOUT_MS");
  });
});

describe("SERVER_VERSION", () => {
  it("matches package.json", () => {
    const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    expect(SERVER_VERSION).toBe(manifest.version);
  });
});
