import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { HttpError, errorHandler } from "../http/errors.js";
import { requestContext } from "../observability/request-context.js";
import { captureLogs } from "../testing/logs.js";
import {
  InMemoryRateLimitStore,
  decide,
  rateLimit,
  type RateLimitOptions,
  type RateLimitStore,
} from "./rate-limiter.js";

/** A clock tests move by hand. */
function clock(start = 1_000_000) {
  let now = start;
  return { now: () => now, advance: (ms: number) => void (now += ms) };
}

function setup(overrides: Partial<RateLimitOptions> = {}) {
  const time = clock();
  const logs = captureLogs();
  const app = express();
  app.use(requestContext({ logger: logs.logger }));
  app.get(
    "/limited",
    rateLimit({
      name: "test",
      rule: { limit: 2, windowMs: 60_000 },
      store: new InMemoryRateLimitStore(time.now),
      key: (req) => req.get("x-who") ?? null,
      now: time.now,
      ...overrides,
    }),
    (_req, res) => void res.json({ ok: true }),
  );
  app.use(errorHandler);
  const hit = (who?: string) => {
    const req = request(app).get("/limited");
    return who ? req.set("x-who", who) : req;
  };
  return { hit, time, logs };
}

describe("decide", () => {
  const rule = { limit: 3, windowMs: 60_000 };

  it("allows hits up to the limit and counts down what remains", () => {
    expect(decide({ count: 1, resetAt: 60_000 }, rule, 0)).toEqual({ allowed: true, limit: 3, remaining: 2, resetSeconds: 60 });
    expect(decide({ count: 3, resetAt: 60_000 }, rule, 0)).toMatchObject({ allowed: true, remaining: 0 });
    expect(decide({ count: 4, resetAt: 60_000 }, rule, 0)).toMatchObject({ allowed: false, remaining: 0 });
  });

  it("rounds the reset up to whole seconds, never below one", () => {
    expect(decide({ count: 1, resetAt: 1_001 }, rule, 0).resetSeconds).toBe(2);
    expect(decide({ count: 1, resetAt: 10 }, rule, 10).resetSeconds).toBe(1);
  });
});

describe("InMemoryRateLimitStore", () => {
  it("counts hits per key within a window and starts afresh after it", async () => {
    const time = clock(0);
    const store = new InMemoryRateLimitStore(time.now);
    expect(await store.hit("a", 1_000)).toEqual({ count: 1, resetAt: 1_000 });
    expect(await store.hit("a", 1_000)).toEqual({ count: 2, resetAt: 1_000 });
    expect(await store.hit("b", 1_000)).toEqual({ count: 1, resetAt: 1_000 });
    time.advance(1_000);
    expect(await store.hit("a", 1_000)).toEqual({ count: 1, resetAt: 2_000 });
  });
});

describe("rateLimit", () => {
  it("lets requests through up to the limit with the window in headers", async () => {
    const { hit } = setup();
    const first = await hit("biz_1");
    expect(first.status).toBe(200);
    expect(first.get("RateLimit-Limit")).toBe("2");
    expect(first.get("RateLimit-Remaining")).toBe("1");
    expect(first.get("RateLimit-Reset")).toBe("60");
    expect((await hit("biz_1")).get("RateLimit-Remaining")).toBe("0");
  });

  it("refuses the request after the limit with 429 and Retry-After, and logs it", async () => {
    const { hit, time, logs } = setup();
    await hit("biz_1");
    await hit("biz_1");
    time.advance(15_000);

    const refused = await hit("biz_1");

    expect(refused.status).toBe(429);
    expect(refused.get("Retry-After")).toBe("45");
    expect(refused.body).toEqual({ error: { code: "RATE_LIMITED", message: "Too many requests. Try again in 45 seconds." } });
    expect(logs.lines).toContainEqual(
      expect.objectContaining({ level: "warn", limit: "test", subject: "biz_1", count: 3, max: 2, msg: "Rate limit exceeded" }),
    );
  });

  it("counts each key separately", async () => {
    const { hit } = setup();
    await hit("biz_1");
    await hit("biz_1");
    expect((await hit("biz_1")).status).toBe(429);
    expect((await hit("biz_2")).status).toBe(200);
  });

  it("allows requests again once the window has passed", async () => {
    const { hit, time } = setup();
    await hit("biz_1");
    await hit("biz_1");
    time.advance(60_000);
    expect((await hit("biz_1")).status).toBe(200);
  });

  it("does not count requests the key function skips", async () => {
    const { hit } = setup();
    for (let i = 0; i < 5; i++) {
      const response = await hit();
      expect(response.status).toBe(200);
      expect(response.get("RateLimit-Limit")).toBeUndefined();
    }
  });

  it("renders the error the route chooses", async () => {
    const { hit } = setup({
      rule: { limit: 1, windowMs: 1_000 },
      limited: (decision) => new HttpError(429, "CHAT_RATE_LIMITED", `Wait ${decision.resetSeconds}s.`),
    });
    await hit("biz_1");
    expect((await hit("biz_1")).body.error).toEqual({ code: "CHAT_RATE_LIMITED", message: "Wait 1s." });
  });

  it("fails open, with a warning, when the store errors", async () => {
    const broken: RateLimitStore = { hit: async () => Promise.reject(new Error("ECONNREFUSED")) };
    const { hit, logs } = setup({ store: broken, rule: { limit: 1, windowMs: 1_000 } });
    expect((await hit("biz_1")).status).toBe(200);
    expect((await hit("biz_1")).status).toBe(200);
    expect(logs.lines).toContainEqual(
      expect.objectContaining({ level: "warn", limit: "test", msg: "Rate limit store unavailable; letting the request through" }),
    );
  });

  it("fails open when the store is too slow", async () => {
    const hanging: RateLimitStore = { hit: () => new Promise(() => {}) };
    const { hit } = setup({ store: hanging, timeoutMs: 20 });
    const response = await hit("biz_1");
    expect(response.status).toBe(200);
    expect(response.get("RateLimit-Limit")).toBeUndefined();
  });

  it("refuses rules that cannot limit anything", () => {
    const store = new InMemoryRateLimitStore();
    const key = () => "x";
    expect(() => rateLimit({ name: "x", store, key, rule: { limit: 0, windowMs: 1_000 } })).toThrow(RangeError);
    expect(() => rateLimit({ name: "x", store, key, rule: { limit: 1, windowMs: 0.5 } })).toThrow(RangeError);
  });
});
