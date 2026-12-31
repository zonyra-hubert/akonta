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
