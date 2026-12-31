import { Redis } from "ioredis";
import { z } from "zod";
import type { RateLimitStore, WindowCount } from "./rate-limiter.js";

/**
 * Increments the key and starts its window on the first hit, in one atomic step: a separate
 * INCR then PEXPIRE could leave a counter without an expiry (a crash in between) that would
 * limit its key forever. A key that somehow lost its expiry gets one again here.
 *
 * Returns { count, milliseconds left in the window }.
 */
export const HIT_SCRIPT = `
local count = redis.call("INCR", KEYS[1])
local ttl = redis.call("PTTL", KEYS[1])
if count == 1 or ttl < 0 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { count, ttl }
`;

/** The one Redis command the store uses; ioredis's client has it. */
export interface RedisEval {
  eval(script: string, numkeys: number, ...args: (string | number)[]): Promise<unknown>;
}

const hitReplySchema = z.tuple([z.number().int().positive(), z.number().int().nonnegative()]);

export interface RedisRateLimitStoreOptions {
  readonly redis: RedisEval;
  /** Namespaces every key, e.g. per test run. Defaults to `akonta:rl:`. */
  readonly prefix?: string;
  readonly now?: () => number;
}

/**
 * Fixed windows in Redis, shared by every API instance, so a limit holds however many run.
 * Each window is one short-lived key that Redis expires on its own.
 */
export class RedisRateLimitStore implements RateLimitStore {
  private readonly redis: RedisEval;
  private readonly prefix: string;
  private readonly now: () => number;

  constructor({ redis, prefix = "akonta:rl:", now = Date.now }: RedisRateLimitStoreOptions) {
    this.redis = redis;
    this.prefix = prefix;
    this.now = now;
  }

  async hit(key: string, windowMs: number): Promise<WindowCount> {
    const reply = await this.redis.eval(HIT_SCRIPT, 1, `${this.prefix}${key}`, windowMs);
    const [count, ttl] = hitReplySchema.parse(reply);
    return { count, resetAt: this.now() + ttl };
  }
}

/**
 * A Redis client for rate limiting. Unlike BullMQ's connection it must not queue commands
 * while disconnected: one quick attempt, then an error, so the limiter can fail open at once.
 * That includes the moment between start-up and the first connection.
 */
export function createRateLimitRedis(url: string, onError: (error: Error) => void = () => {}): Redis {
  const redis = new Redis(url, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 2_000,
    lazyConnect: false,
  });
  // Commands fail on their own while Redis is away; without a listener the client's
  // connection errors would crash the process.
  redis.on("error", onError);
  return redis;
}
