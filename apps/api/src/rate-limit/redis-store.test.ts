import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HIT_SCRIPT, RedisRateLimitStore, createRateLimitRedis, type RedisEval } from "./redis-store.js";

/** A stand-in that records the call and answers with a fixed reply. */
function fakeRedis(reply: unknown) {
  const calls: unknown[][] = [];
  const redis: RedisEval = {
    eval: async (...args) => {
      calls.push(args);
      return reply;
    },
  };
  return { redis, calls };
}

describe("RedisRateLimitStore", () => {
  it("runs the hit script on the prefixed key with the window", async () => {
    const { redis, calls } = fakeRedis([3, 42_000]);
    const store = new RedisRateLimitStore({ redis, prefix: "t:", now: () => 1_000 });

    await expect(store.hit("chat:biz_1", 60_000)).resolves.toEqual({ count: 3, resetAt: 43_000 });
    expect(calls).toEqual([[HIT_SCRIPT, 1, "t:chat:biz_1", 60_000]]);
  });

  it("prefixes keys with akonta:rl: by default", async () => {
    const { redis, calls } = fakeRedis([1, 1_000]);
    await new RedisRateLimitStore({ redis }).hit("webhook:biz_1", 1_000);
    expect(calls[0]![2]).toBe("akonta:rl:webhook:biz_1");
  });

  it.each([[null], ["3"], [[0, 1_000]], [[1, -1]], [[1]]])("rejects a reply it cannot trust (%j)", async (reply) => {
    const store = new RedisRateLimitStore({ redis: fakeRedis(reply).redis });
    await expect(store.hit("k", 1_000)).rejects.toThrow();
  });
});

const redisUrl = process.env.TEST_REDIS_URL;

describe.skipIf(!redisUrl)("RedisRateLimitStore (Redis)", () => {
  const redis = createRateLimitRedis(redisUrl ?? "redis://localhost:6379");
  const prefix = `test-rl-${randomUUID()}:`;

  // Commands are refused, not queued, until the connection is up.
  beforeAll(async () => {
    if (redis.status !== "ready") await once(redis, "ready");
  });

  afterAll(async () => {
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length > 0) await redis.del(...keys);
    await redis.quit();
  });

  it("counts hits within a window and sets the expiry on the first", async () => {
    const store = new RedisRateLimitStore({ redis, prefix });
    const first = await store.hit("a", 60_000);
    const second = await store.hit("a", 60_000);

    expect([first.count, second.count]).toEqual([1, 2]);
    const ttl = await redis.pttl(`${prefix}a`);
    expect(ttl).toBeGreaterThan(59_000);
    expect(ttl).toBeLessThanOrEqual(60_000);
  });

  it("starts a new window once the key expires", async () => {
    const store = new RedisRateLimitStore({ redis, prefix });
    await store.hit("short", 50);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect((await store.hit("short", 50)).count).toBe(1);
  });

  it("puts an expiry back on a counter that lost it", async () => {
    await redis.set(`${prefix}stuck`, "7");
    const store = new RedisRateLimitStore({ redis, prefix });
    expect((await store.hit("stuck", 10_000)).count).toBe(8);
    expect(await redis.pttl(`${prefix}stuck`)).toBeGreaterThan(0);
  });

  it("counts every one of many concurrent hits exactly once", async () => {
    const store = new RedisRateLimitStore({ redis, prefix });
    const counts = await Promise.all(Array.from({ length: 50 }, () => store.hit("burst", 60_000)));
    expect(counts.map((c) => c.count).sort((a, b) => a - b)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });
});

describe("createRateLimitRedis", () => {
  it("fails a command quickly instead of queueing it while Redis is unreachable", async () => {
    const errors: Error[] = [];
    // Port 1 is never a Redis server.
    const redis = createRateLimitRedis("redis://127.0.0.1:1", (error) => errors.push(error));
    const store = new RedisRateLimitStore({ redis });
    const started = Date.now();
    await expect(store.hit("k", 1_000)).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(2_000);
    redis.disconnect();
  });
});
