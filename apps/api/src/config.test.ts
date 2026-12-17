import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { loadConfig, loadWorkerConfig } from "./config.js";

const base = {
  AUTH_SECRET: "a-long-enough-auth-secret-value",
  DATABASE_URL: "postgresql://localhost/akonta",
  PAYSTACK_KEY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
};

describe("loadConfig", () => {
  it("applies defaults", () => {
    const config = loadConfig(base);
    expect(config.port).toBe(4000);
    expect(config.webOrigin).toBe("http://localhost:3000");
    expect(config.serviceTokenKey).toHaveLength(32);
    expect(config.paystackKeyEncryptionKey).toHaveLength(32);
    expect(config.paystackCallbackUrl).toBe("http://localhost:3000/dashboard");
    expect(config.invoiceCallbackUrl).toBe("http://localhost:3000/payment-complete");
    expect(config.publicUrl).toBe("http://localhost:4000");
    expect(config.redisUrl).toBe("redis://localhost:6379");
  });

  it("accepts redis:// and rediss:// URLs for REDIS_URL and nothing else", () => {
    expect(loadConfig({ ...base, REDIS_URL: "rediss://default:pw@cache.internal:6380/2" }).redisUrl).toBe(
      "rediss://default:pw@cache.internal:6380/2",
    );
    expect(() => loadConfig({ ...base, REDIS_URL: "http://localhost:6379" })).toThrow(/REDIS_URL/);
    expect(() => loadConfig({ ...base, REDIS_URL: "localhost:6379" })).toThrow(/REDIS_URL/);
  });

  it("builds the default public URL from PORT, and lets API_PUBLIC_URL override it", () => {
    expect(loadConfig({ ...base, PORT: "8080" }).publicUrl).toBe("http://localhost:8080");
    expect(loadConfig({ ...base, API_PUBLIC_URL: "https://akonta.trycloudflare.com/" }).publicUrl).toBe(
      "https://akonta.trycloudflare.com",
    );
    expect(() => loadConfig({ ...base, API_PUBLIC_URL: "ftp://example.com" })).toThrow(/API_PUBLIC_URL/);
  });

  it("reads overrides and trims a trailing slash from the web origin", () => {
    const config = loadConfig({ ...base, PORT: "8080", WEB_ORIGIN: "https://app.akonta.dev/" });
    expect(config).toMatchObject({
      port: 8080,
      webOrigin: "https://app.akonta.dev",
      paystackCallbackUrl: "https://app.akonta.dev/dashboard",
      invoiceCallbackUrl: "https://app.akonta.dev/payment-complete",
    });
  });

  it("lets PAYSTACK_CALLBACK_URL override the default, but only with http(s)", () => {
    const callback = "https://app.akonta.dev/payments/done";
    expect(loadConfig({ ...base, PAYSTACK_CALLBACK_URL: callback }).paystackCallbackUrl).toBe(callback);
    expect(() => loadConfig({ ...base, PAYSTACK_CALLBACK_URL: "javascript:alert(1)" })).toThrow(
      /PAYSTACK_CALLBACK_URL/,
    );
  });

  it("lists every missing variable at once", () => {
    expect(() => loadConfig({})).toThrow(/AUTH_SECRET[\s\S]*DATABASE_URL[\s\S]*PAYSTACK_KEY_ENCRYPTION_KEY/);
  });

  it("rejects an encryption key of the wrong size", () => {
    expect(() =>
      loadConfig({ ...base, PAYSTACK_KEY_ENCRYPTION_KEY: randomBytes(16).toString("base64") }),
    ).toThrow(/32 bytes[\s\S]*PAYSTACK_KEY_ENCRYPTION_KEY/);
  });

  it("rejects a port that is not a port", () => {
    expect(() => loadConfig({ ...base, PORT: "99999" })).toThrow(/PORT/);
  });
});

describe("loadWorkerConfig", () => {
  it("needs only the database, with defaults for Redis and concurrency", () => {
    expect(loadWorkerConfig({ DATABASE_URL: "postgresql://localhost/akonta" })).toEqual({
      redisUrl: "redis://localhost:6379",
      concurrency: 5,
    });
  });

  it("reads REDIS_URL and WORKER_CONCURRENCY", () => {
    expect(
      loadWorkerConfig({
        DATABASE_URL: "postgresql://localhost/akonta",
        REDIS_URL: "rediss://cache.internal:6380",
        WORKER_CONCURRENCY: "12",
      }),
    ).toEqual({ redisUrl: "rediss://cache.internal:6380", concurrency: 12 });
  });

  it("rejects a missing database and out-of-range concurrency", () => {
    expect(() => loadWorkerConfig({})).toThrow(/DATABASE_URL/);
    for (const value of ["0", "51", "2.5", "many"]) {
      expect(() => loadWorkerConfig({ DATABASE_URL: "postgresql://x", WORKER_CONCURRENCY: value })).toThrow(
        /WORKER_CONCURRENCY/,
      );
    }
  });
});
