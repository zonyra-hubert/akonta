import { PAYSTACK_SIGNATURE_HEADER } from "@akonta/paystack";
import express, { Router, type ErrorRequestHandler } from "express";
import { z } from "zod";
import { HttpError } from "../http/errors.js";
import { requestLogger } from "../observability/request-context.js";
import { PaystackConnectionError } from "../paystack/connection-service.js";
import { webhookRateLimit, type RouteRateLimit } from "../rate-limit/limits.js";
import {
  WebhookRejectedError,
  type ReceivePaystackWebhook,
  type WebhookRejectionCode,
} from "../webhooks/receive-paystack-webhook.js";

/** Paystack events are a few kilobytes; anything near this is not from Paystack. */
export const WEBHOOK_BODY_LIMIT = "256kb";

/** Business ids are cuids; tests use short ids like "biz_1". */
const businessIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/**
 * The URL a business pastes into Paystack (Settings → API Keys & Webhooks) so its events
 * reach {@link createWebhooksRouter}. One URL per business, because each business signs with
 * its own secret key and the URL is how we know which key to check.
 */
export function paystackWebhookUrl(publicUrl: string, businessId: string): string {
  return `${publicUrl}/webhooks/paystack/${encodeURIComponent(businessId)}`;
}

export interface WebhookDependencies {
  readonly receivePaystackWebhook: ReceivePaystackWebhook;
  /** Caps deliveries per business URL. Omit for no limit (tests that do not exercise it). */
  readonly rateLimit?: RouteRateLimit;
}

/**
 * `/webhooks`: unauthenticated endpoints that third parties call. Each proves itself with a
 * signature instead of a service token.
 *
 * - `POST /paystack/:businessId` takes a Paystack event for that business. 200 means "stored,
 *   do not send again", including for a retry we already have. Anything else makes Paystack
 *   retry, which is what we want for our own failures (a 500 while the database is down) and
 *   harmless for deliveries we refuse (bad signature, malformed body).
 *
 * Mount it before `express.json()`: the signature covers the exact bytes Paystack sent, so the
 * body must reach the handler unparsed.
 */
export function createWebhooksRouter({ receivePaystackWebhook, rateLimit }: WebhookDependencies): Router {
  const router = Router();
  const limit = rateLimit ? [webhookRateLimit(rateLimit, (req) => validBusinessId(req.params.businessId))] : [];

  router.post(
    "/paystack/:businessId",
    // First: a flood is turned away before its body is read or its signature checked.
    ...limit,
    // Whatever the Content-Type, keep the bytes: a missing header must not skip verification.
    express.raw({ type: () => true, limit: WEBHOOK_BODY_LIMIT }),
    async (req, res) => {
      const businessId = validBusinessId(req.params.businessId);
      if (!businessId) throw new HttpError(404, "NOT_FOUND", "Unknown webhook.");
      // Everything logged about this delivery from here on says which business it was for.
      res.locals.log = requestLogger(res).child({ businessId });

      const received = await receivePaystackWebhook({
        businessId,
        rawBody: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0),
        signature: req.get(PAYSTACK_SIGNATURE_HEADER),
      });
      res.status(200).json({ received: true, duplicate: received.duplicate });
    },
  );

  router.use(webhookErrorMapper);
  return router;
}

function validBusinessId(value: unknown): string | null {
  const parsed = businessIdSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

const rejectionStatus: Record<WebhookRejectionCode, number> = {
  SIGNATURE_INVALID: 401,
  MALFORMED_EVENT: 400,
  BUSINESS_MISMATCH: 422,
};

/**
 * Turns refused deliveries into terse HTTP errors. Callers learn which rule failed but never
 * why in detail; the specifics go to our logs, where an operator can act on them.
 */
const webhookErrorMapper: ErrorRequestHandler = (error, _req, res, next) => {
  if (error instanceof WebhookRejectedError) {
    requestLogger(res).warn({ code: error.code, reason: error.message }, "Rejected Paystack webhook");
    next(new HttpError(rejectionStatus[error.code], error.code, "Webhook rejected."));
    return;
  }
  if (error instanceof PaystackConnectionError && error.code === "NOT_CONNECTED") {
    requestLogger(res).warn("Paystack webhook for a business without keys");
    next(new HttpError(404, "PAYSTACK_NOT_CONNECTED", "Unknown webhook."));
    return;
  }
  next(error);
};
