import type { Request, RequestHandler, Response } from "express";
import { HttpError } from "../http/errors.js";
import { requestLogger } from "../observability/request-context.js";

/** At most `limit` requests per key in each window of `windowMs`. */
export interface RateLimitRule {
  readonly limit: number;
  readonly windowMs: number;
}

/** How many hits a key has had in its current window, and when that window ends (epoch ms). */
export interface WindowCount {
  readonly count: number;
  readonly resetAt: number;
}

/**
 * Counts hits per key in fixed windows. Every API instance must share one store for a limit to
 * hold across instances, so production uses Redis; tests and single-process runs can use
 * {@link InMemoryRateLimitStore}.
 */
export interface RateLimitStore {
  /** Records one hit for `key` and returns the window's count including it. */
  hit(key: string, windowMs: number): Promise<WindowCount>;
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly limit: number;
  readonly remaining: number;
  /** Whole seconds until the window resets, at least 1. */
  readonly resetSeconds: number;
}

/** Whether a hit is within the rule, and what to tell the caller about the window. */
export function decide({ count, resetAt }: WindowCount, rule: RateLimitRule, now: number): RateLimitDecision {
  return {
    allowed: count <= rule.limit,
    limit: rule.limit,
    remaining: Math.max(0, rule.limit - count),
    resetSeconds: Math.max(1, Math.ceil((resetAt - now) / 1000)),
  };
}

/** @throws RangeError for a limit or window that is not a positive integer. */
export function assertRule(rule: RateLimitRule): void {
  if (!Number.isInteger(rule.limit) || rule.limit < 1) throw new RangeError("limit must be a positive integer");
  if (!Number.isInteger(rule.windowMs) || rule.windowMs < 1) throw new RangeError("windowMs must be a positive integer");
}

/**
 * Fixed windows in this process's memory. Fine for tests and a single instance; with several,
 * each would allow the full limit, so use the Redis store there.
 */
export class InMemoryRateLimitStore implements RateLimitStore {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  async hit(key: string, windowMs: number): Promise<WindowCount> {
    const now = this.now();
    this.prune(now);
    const current = this.windows.get(key);
    if (current && current.resetAt > now) {
      current.count += 1;
      return { ...current };
    }
    const fresh = { count: 1, resetAt: now + windowMs };
    this.windows.set(key, fresh);
    return { ...fresh };
  }

  /** Drops finished windows, so keys seen once do not pile up forever. */
  private prune(now: number): void {
    for (const [key, window] of this.windows) if (window.resetAt <= now) this.windows.delete(key);
  }
}

/** The 429 a limited caller receives, in the API's usual error shape. */
export type LimitedError = (decision: RateLimitDecision) => HttpError;

export interface RateLimitOptions {
  /** Namespaces the keys, e.g. `chat` or `webhook`, so two limits never share a counter. */
  readonly name: string;
  readonly rule: RateLimitRule;
  readonly store: RateLimitStore;
  /** Who is being limited (a business, an IP). Return null to let the request through uncounted. */
  readonly key: (req: Request, res: Response) => string | null;
  readonly limited?: LimitedError;
  /** How long to wait for the store before letting the request through. */
  readonly timeoutMs?: number;
  readonly now?: () => number;
}

/** Waiting longer than this for Redis would make every request slow during an outage. */
export const DEFAULT_RATE_LIMIT_TIMEOUT_MS = 250;

const defaultLimited: LimitedError = (decision) =>
  new HttpError(429, "RATE_LIMITED", `Too many requests. Try again in ${decision.resetSeconds} seconds.`);

/**
 * Express middleware enforcing `rule` per key. Every counted response carries
 * `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` (seconds); a refused one is a
 * 429 with `Retry-After`.
 *
 * Fails open: if the store errors or is slow, the request goes through and a warning is logged.
 * The limits protect our Anthropic spend and the webhook pipeline from floods; turning every
 * request away because Redis blinked would be the worse outage.
 */
export function rateLimit({
  name,
  rule,
  store,
  key,
  limited = defaultLimited,
  timeoutMs = DEFAULT_RATE_LIMIT_TIMEOUT_MS,
  now = Date.now,
}: RateLimitOptions): RequestHandler {
  assertRule(rule);
  return async (req, res, next) => {
    const subject = key(req, res);
    if (subject === null) {
      next();
      return;
    }

    let count: WindowCount;
    try {
      count = await withTimeout(store.hit(`${name}:${subject}`, rule.windowMs), timeoutMs);
    } catch (error) {
      requestLogger(res).warn({ err: error, limit: name }, "Rate limit store unavailable; letting the request through");
      next();
      return;
    }

    const decision = decide(count, rule, now());
    res.setHeader("RateLimit-Limit", String(decision.limit));
    res.setHeader("RateLimit-Remaining", String(decision.remaining));
    res.setHeader("RateLimit-Reset", String(decision.resetSeconds));
    if (decision.allowed) {
      next();
      return;
    }
    res.setHeader("Retry-After", String(decision.resetSeconds));
    requestLogger(res).warn({ limit: name, subject, count: count.count, max: rule.limit }, "Rate limit exceeded");
    next(limited(decision));
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Rate limit store did not answer within ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
