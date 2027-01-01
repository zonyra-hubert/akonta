import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MIN_PRODUCTION_AUTH_SECRET_LENGTH, loadConfig, loadWorkerConfig, productionConfigProblems } from "./config.js";

const base = {
  AUTH_SECRET: "a-long-enough-auth-secret-value-for-tests",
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
    expect(config.paystackBaseUrl).toBe("https://api.paystack.co");
    expect(config.logLevel).toBe("info");
    expect(config.rateLimits).toEqual({ chatPerMinute: 20, webhookPerMinute: 300 });
    expect(config.sentry).toBeNull();
  });

  it("turns Sentry on with SENTRY_DSN, naming the environment after NODE_ENV unless told", () => {
    const dsn = "https://public@o0.ingest.sentry.io/0";
    expect(loadConfig({ ...base, SENTRY_DSN: dsn }).sentry).toEqual({ dsn, environment: "development" });
    expect(loadConfig({ ...base, SENTRY_DSN: dsn, NODE_ENV: "production" }).sentry?.environment).toBe("production");
    expect(
      loadConfig({ ...base, SENTRY_DSN: dsn, NODE_ENV: "production", SENTRY_ENVIRONMENT: "staging", SENTRY_RELEASE: "abc123" })
        .sentry,
    ).toEqual({ dsn, environment: "staging", release: "abc123" });
    expect(() => loadConfig({ ...base, SENTRY_DSN: "not a url" })).toThrow(/SENTRY_DSN/);
  });

  it("reads Sentry for the worker too", () => {
    const dsn = "https://public@o0.ingest.sentry.io/0";
    expect(loadWorkerConfig({ DATABASE_URL: base.DATABASE_URL, SENTRY_DSN: dsn }).sentry).toEqual({
      dsn,
      environment: "development",
    });
  });

  it("reads CHAT_RATE_LIMIT within 1-1000 per minute", () => {
    expect(loadConfig({ ...base, CHAT_RATE_LIMIT: "5" }).rateLimits.chatPerMinute).toBe(5);
    expect(() => loadConfig({ ...base, CHAT_RATE_LIMIT: "0" })).toThrow(/CHAT_RATE_LIMIT/);
    expect(() => loadConfig({ ...base, CHAT_RATE_LIMIT: "1.5" })).toThrow(/CHAT_RATE_LIMIT/);
  });

  it("reads WEBHOOK_RATE_LIMIT, never so low that Paystack's own bursts are refused", () => {
    expect(loadConfig({ ...base, WEBHOOK_RATE_LIMIT: "1200" }).rateLimits.webhookPerMinute).toBe(1200);
    expect(() => loadConfig({ ...base, WEBHOOK_RATE_LIMIT: "5" })).toThrow(/WEBHOOK_RATE_LIMIT/);
  });

  it("reads LOG_LEVEL and rejects levels pino does not have", () => {
    expect(loadConfig({ ...base, LOG_LEVEL: "debug" }).logLevel).toBe("debug");
    expect(() => loadConfig({ ...base, LOG_LEVEL: "verbose" })).toThrow(/LOG_LEVEL must be one of/);
  });

  it("treats every blank optional variable as unset, as Docker Compose passes them", () => {
    const blank = {
      LOG_LEVEL: "",
      PORT: "",
      WEB_ORIGIN: "",
      PAYSTACK_CALLBACK_URL: "",
      API_PUBLIC_URL: "",
      PAYSTACK_BASE_URL: "",
      REDIS_URL: "",
      ANTHROPIC_API_KEY: "",
      ANTHROPIC_BASE_URL: "",
      ANTHROPIC_MODEL: "",
      AGENT_MAX_STEPS: "",
      AGENT_TIMEOUT_MS: "",
      CHAT_RATE_LIMIT: "",
      WEBHOOK_RATE_LIMIT: "",
      SENTRY_DSN: "",
      SENTRY_ENVIRONMENT: "",
      SENTRY_RELEASE: "",
    };
    expect(loadConfig({ ...base, ...blank })).toEqual(loadConfig(base));
  });

  it("still requires the secrets when they are blank", () => {
    expect(() => loadConfig({ ...base, AUTH_SECRET: "" })).toThrow(/AUTH_SECRET must be set/);
    expect(() => loadConfig({ ...base, PAYSTACK_KEY_ENCRYPTION_KEY: "" })).toThrow(
      /PAYSTACK_KEY_ENCRYPTION_KEY must be set/,
    );
    expect(() => loadConfig({ ...base, DATABASE_URL: "" })).toThrow(/DATABASE_URL must point at PostgreSQL/);
  });

  it("lets PAYSTACK_BASE_URL point at another https origin or a local stub", () => {
    expect(loadConfig({ ...base, PAYSTACK_BASE_URL: "https://paystack.proxy.internal/" }).paystackBaseUrl).toBe(
      "https://paystack.proxy.internal",
    );
    expect(loadConfig({ ...base, PAYSTACK_BASE_URL: "http://localhost:4010" }).paystackBaseUrl).toBe(
      "http://localhost:4010",
    );
    expect(loadConfig({ ...base, PAYSTACK_BASE_URL: "http://127.0.0.1:4010" }).paystackBaseUrl).toBe(
      "http://127.0.0.1:4010",
    );
    expect(loadConfig({ ...base, PAYSTACK_BASE_URL: "" }).paystackBaseUrl).toBe("https://api.paystack.co");
  });

  it("refuses a PAYSTACK_BASE_URL that would send secret keys in clear text", () => {
    expect(() => loadConfig({ ...base, PAYSTACK_BASE_URL: "http://paystack.example.com" })).toThrow(
      /PAYSTACK_BASE_URL must use https unless it points at localhost/,
    );
    expect(() => loadConfig({ ...base, PAYSTACK_BASE_URL: "ftp://localhost" })).toThrow(/PAYSTACK_BASE_URL/);
    expect(() => loadConfig({ ...base, PAYSTACK_BASE_URL: "not a url" })).toThrow(/PAYSTACK_BASE_URL/);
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

  it("leaves chat off without an Anthropic key, including a blank one", () => {
    expect(loadConfig(base).chat).toBeNull();
    expect(loadConfig({ ...base, ANTHROPIC_API_KEY: "" }).chat).toBeNull();
  });

  it("turns chat on with an Anthropic key and default limits", () => {
    expect(loadConfig({ ...base, ANTHROPIC_API_KEY: "sk-ant-test-key" }).chat).toEqual({
      anthropicApiKey: "sk-ant-test-key",
      anthropicBaseUrl: "https://api.anthropic.com",
      model: "claude-sonnet-4-5",
      maxSteps: 6,
      timeoutMs: 45_000,
    });
  });

  it("lets ANTHROPIC_BASE_URL point the agent at a local stub, never at plain http elsewhere", () => {
    const env = { ...base, ANTHROPIC_API_KEY: "sk-ant-test-key" };
    expect(loadConfig({ ...env, ANTHROPIC_BASE_URL: "http://localhost:4020/" }).chat?.anthropicBaseUrl).toBe(
      "http://localhost:4020",
    );
    expect(loadConfig({ ...env, ANTHROPIC_BASE_URL: "" }).chat?.anthropicBaseUrl).toBe("https://api.anthropic.com");
    expect(() => loadConfig({ ...env, ANTHROPIC_BASE_URL: "http://anthropic.example.com" })).toThrow(
      /ANTHROPIC_BASE_URL must use https unless it points at localhost/,
    );
  });

  it("reads the chat model and limits, treating blanks as unset", () => {
    const chat = loadConfig({
      ...base,
      ANTHROPIC_API_KEY: "sk-ant-test-key",
      ANTHROPIC_MODEL: "claude-haiku-4-5",
      AGENT_MAX_STEPS: "3",
      AGENT_TIMEOUT_MS: "",
    }).chat;
    expect(chat).toMatchObject({ model: "claude-haiku-4-5", maxSteps: 3, timeoutMs: 45_000 });
  });

  it("rejects a malformed Anthropic key, model or limit", () => {
    const withChat = { ...base, ANTHROPIC_API_KEY: "sk-ant-test-key" };
    expect(() => loadConfig({ ...base, ANTHROPIC_API_KEY: "sk_test_paystack" })).toThrow(/ANTHROPIC_API_KEY/);
    expect(() => loadConfig({ ...withChat, ANTHROPIC_MODEL: "claude sonnet" })).toThrow(/ANTHROPIC_MODEL/);
    expect(() => loadConfig({ ...withChat, AGENT_MAX_STEPS: "0" })).toThrow(/AGENT_MAX_STEPS/);
    expect(() => loadConfig({ ...withChat, AGENT_TIMEOUT_MS: "500" })).toThrow(/AGENT_TIMEOUT_MS/);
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

describe("production rules", () => {
  const production = {
    ...base,
    NODE_ENV: "production",
    AUTH_SECRET: "x".repeat(MIN_PRODUCTION_AUTH_SECRET_LENGTH),
    WEB_ORIGIN: "https://app.akonta.test",
    API_PUBLIC_URL: "https://api.akonta.test",
  };

  it("accepts a production setup with a long secret and https origins", () => {
    const config = loadConfig(production);
    expect(config.webOrigin).toBe("https://app.akonta.test");
    expect(config.publicUrl).toBe("https://api.akonta.test");
  });

  it("refuses a short AUTH_SECRET in production, which would make service tokens guessable", () => {
    const short = "x".repeat(MIN_PRODUCTION_AUTH_SECRET_LENGTH - 1);
    expect(() => loadConfig({ ...production, AUTH_SECRET: short })).toThrow(/AUTH_SECRET must be at least 32 characters/);
    // The same secret is fine while developing.
    expect(() => loadConfig({ ...production, AUTH_SECRET: short, NODE_ENV: "development" })).not.toThrow();
  });

  it.each(["WEB_ORIGIN", "API_PUBLIC_URL", "PAYSTACK_CALLBACK_URL"])("refuses a plain-http %s in production", (name) => {
    expect(() => loadConfig({ ...production, [name]: "http://akonta.example.com" })).toThrow(
      new RegExp(`${name} must use https in production`),
    );
  });

  it("allows http to localhost in production, as Docker Compose and the end-to-end tests use", () => {
    const local = {
      ...production,
      WEB_ORIGIN: "http://localhost:3000",
      API_PUBLIC_URL: "http://127.0.0.1:4000",
      PAYSTACK_CALLBACK_URL: "http://localhost:3000/dashboard",
    };
    expect(() => loadConfig(local)).not.toThrow();
  });

  it("treats the default public URL (http://localhost:PORT) as fine", () => {
    const { API_PUBLIC_URL: _unset, ...withoutPublicUrl } = production;
    expect(loadConfig(withoutPublicUrl).publicUrl).toBe("http://localhost:4000");
  });

  it("lists every problem at once, so one failed boot shows them all", () => {
    const problems = productionConfigProblems({
      NODE_ENV: "production",
      AUTH_SECRET: "short",
      WEB_ORIGIN: "http://app.example.com",
      API_PUBLIC_URL: "http://api.example.com",
    });
    expect(problems).toHaveLength(3);
  });

  it("has nothing to say outside production", () => {
    expect(productionConfigProblems({ AUTH_SECRET: "short", WEB_ORIGIN: "http://app.example.com" })).toEqual([]);
    expect(productionConfigProblems({ NODE_ENV: "test", AUTH_SECRET: "short", WEB_ORIGIN: "http://x.example" })).toEqual([]);
  });

  it("does not let a look-alike host pass as localhost", () => {
    const problems = productionConfigProblems({
      NODE_ENV: "production",
      AUTH_SECRET: production.AUTH_SECRET,
      WEB_ORIGIN: "http://localhost.attacker.example",
    });
    expect(problems).toEqual(["WEB_ORIGIN must use https in production unless it points at localhost"]);
  });
});

describe("loadWorkerConfig", () => {
  it("needs only the database, with defaults for Redis and concurrency", () => {
    expect(loadWorkerConfig({ DATABASE_URL: "postgresql://localhost/akonta" })).toEqual({
      logLevel: "info",
      sentry: null,
      redisUrl: "redis://localhost:6379",
      concurrency: 5,
      reconciliation: null,
    });
  });

  it("treats a blank REDIS_URL, WORKER_CONCURRENCY or encryption key as unset", () => {
    const env = { DATABASE_URL: base.DATABASE_URL };
    const blank = {
      ...env,
      LOG_LEVEL: "",
      REDIS_URL: "",
      WORKER_CONCURRENCY: "",
      PAYSTACK_KEY_ENCRYPTION_KEY: "",
      PAYSTACK_BASE_URL: "",
      RECONCILIATION_CRON: "",
      RECONCILIATION_DAYS: "",
    };
    expect(loadWorkerConfig(blank)).toEqual(loadWorkerConfig(env));
    expect(loadWorkerConfig(blank).concurrency).toBe(5);
  });

  it("reads REDIS_URL and WORKER_CONCURRENCY", () => {
    expect(
      loadWorkerConfig({
        DATABASE_URL: "postgresql://localhost/akonta",
        REDIS_URL: "rediss://cache.internal:6380",
        WORKER_CONCURRENCY: "12",
      }),
    ).toEqual({
      logLevel: "info",
      sentry: null,
      redisUrl: "rediss://cache.internal:6380",
      concurrency: 12,
      reconciliation: null,
    });
  });

  it("reads LOG_LEVEL like the API", () => {
    expect(loadWorkerConfig({ DATABASE_URL: base.DATABASE_URL, LOG_LEVEL: "warn" }).logLevel).toBe("warn");
    expect(() => loadWorkerConfig({ DATABASE_URL: base.DATABASE_URL, LOG_LEVEL: "loud" })).toThrow(/LOG_LEVEL/);
  });

  it("rejects a missing database and out-of-range concurrency", () => {
    expect(() => loadWorkerConfig({})).toThrow(/DATABASE_URL/);
    for (const value of ["0", "51", "2.5", "many"]) {
      expect(() => loadWorkerConfig({ DATABASE_URL: "postgresql://x", WORKER_CONCURRENCY: value })).toThrow(
        /WORKER_CONCURRENCY/,
      );
    }
  });

  it("turns reconciliation on with the encryption key, daily at 06:00 over 14 days", () => {
    const config = loadWorkerConfig({
      DATABASE_URL: "postgresql://localhost/akonta",
      PAYSTACK_KEY_ENCRYPTION_KEY: base.PAYSTACK_KEY_ENCRYPTION_KEY,
    });
    expect(config.reconciliation).toEqual({
      paystackKeyEncryptionKey: Buffer.from(base.PAYSTACK_KEY_ENCRYPTION_KEY, "base64"),
      paystackBaseUrl: "https://api.paystack.co",
      cron: "0 6 * * *",
      periodDays: 14,
    });
  });

  it("reads RECONCILIATION_CRON and RECONCILIATION_DAYS, and treats blanks as unset", () => {
    const config = loadWorkerConfig({
      DATABASE_URL: "postgresql://localhost/akonta",
      PAYSTACK_KEY_ENCRYPTION_KEY: base.PAYSTACK_KEY_ENCRYPTION_KEY,
      RECONCILIATION_CRON: "  30   5 * * 1-5 ",
      RECONCILIATION_DAYS: "30",
    });
    expect(config.reconciliation).toMatchObject({ cron: "30 5 * * 1-5", periodDays: 30 });
    expect(loadWorkerConfig({ DATABASE_URL: "postgresql://x", PAYSTACK_KEY_ENCRYPTION_KEY: "" }).reconciliation).toBeNull();
  });

  it("reconciles against PAYSTACK_BASE_URL when it is set, with the API's rules", () => {
    const env = { DATABASE_URL: "postgresql://x", PAYSTACK_KEY_ENCRYPTION_KEY: base.PAYSTACK_KEY_ENCRYPTION_KEY };
    expect(loadWorkerConfig({ ...env, PAYSTACK_BASE_URL: "http://localhost:4010/" }).reconciliation).toMatchObject({
      paystackBaseUrl: "http://localhost:4010",
    });
    expect(() => loadWorkerConfig({ ...env, PAYSTACK_BASE_URL: "http://paystack.example.com" })).toThrow(
      /PAYSTACK_BASE_URL/,
    );
  });

  it("rejects a malformed key, cron pattern or period", () => {
    const db = { DATABASE_URL: "postgresql://x" };
    expect(() => loadWorkerConfig({ ...db, PAYSTACK_KEY_ENCRYPTION_KEY: "too-short" })).toThrow(/PAYSTACK_KEY_ENCRYPTION_KEY/);
    expect(() => loadWorkerConfig({ ...db, RECONCILIATION_CRON: "daily" })).toThrow(/RECONCILIATION_CRON/);
    for (const value of ["0", "91", "1.5"]) {
      expect(() => loadWorkerConfig({ ...db, RECONCILIATION_DAYS: value })).toThrow(/RECONCILIATION_DAYS/);
    }
  });
});
