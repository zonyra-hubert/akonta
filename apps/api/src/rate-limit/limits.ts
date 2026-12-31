import type { Request, RequestHandler, Response } from "express";
import { businessAuth } from "../auth/authenticate.js";
import { HttpError } from "../http/errors.js";
import { rateLimit, type RateLimitRule, type RateLimitStore } from "./rate-limiter.js";

/** Every limit counts per minute: easy to reason about and to state in an error message. */
export const ONE_MINUTE_MS = 60_000;

/** A rule and the store that counts it, as the routes receive them. */
export interface RouteRateLimit {
  readonly store: RateLimitStore;
  readonly rule: RateLimitRule;
}

/** Questions one business may ask per minute when CHAT_RATE_LIMIT is not set. */
export const DEFAULT_CHAT_LIMIT_PER_MINUTE = 20;

/** Paystack deliveries one business's webhook URL accepts per minute when WEBHOOK_RATE_LIMIT is not set. */
export const DEFAULT_WEBHOOK_LIMIT_PER_MINUTE = 300;

/**
 * Limits deliveries per business webhook URL, before the body is read or the signature checked,
 * so a flood of junk at one URL costs neither an HMAC nor a database lookup and cannot slow
 * other businesses down. The default sits far above what a small business's Paystack sends;
 * if real events are ever refused, Paystack retries them later, so nothing is lost.
 *
 * @param businessIdOf the URL's business id, or null when it is not a valid one (left to 404).
 */
export function webhookRateLimit(
  { store, rule }: RouteRateLimit,
  businessIdOf: (req: Request) => string | null,
): RequestHandler {
  return rateLimit({
    name: "webhook",
    rule,
    store,
    key: (req) => businessIdOf(req),
    limited: () => new HttpError(429, "RATE_LIMITED", "Too many webhook deliveries. Try again later."),
  });
}

/**
 * Limits chat questions per business, whoever in it asks. Each question can cost several
 * Claude calls, so this caps what one account (or a stolen session) can spend; an owner asking
 * as fast as they can type stays well under it.
 */
export function chatRateLimit({ store, rule }: RouteRateLimit): RequestHandler {
  return rateLimit({
    name: "chat",
    rule,
    store,
    key: (_req: Request, res: Response) => businessAuth(res).businessId,
    limited: ({ resetSeconds }) =>
      new HttpError(
        429,
        "CHAT_RATE_LIMITED",
        `You have asked a lot of questions in the last minute. Try again in ${resetSeconds} seconds.`,
      ),
  });
}
