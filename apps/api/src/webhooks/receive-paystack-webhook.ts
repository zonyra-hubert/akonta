import { isUtf8 } from "node:buffer";
import { PaystackEventStatus, type Prisma } from "@akonta/db";
import { metadataBusinessId, parseWebhookEvent, webhookIdempotencyKey } from "@akonta/paystack";
import type { PaystackConnections } from "../paystack/connection-service.js";
import type { PaystackEventQueue } from "../posting/queue.js";
import type { PaystackEventStore } from "./event-store.js";

export type WebhookRejectionCode =
  /** The signature is missing or was not made with this business's secret key. */
  | "SIGNATURE_INVALID"
  /** Correctly signed, but not a Paystack event we can read. */
  | "MALFORMED_EVENT"
  /** Signed by this business's key, but the payment was started for a different business. */
  | "BUSINESS_MISMATCH";

/** A delivery we refuse to store. The message is for logs; Paystack only sees the status. */
export class WebhookRejectedError extends Error {
  constructor(
    readonly code: WebhookRejectionCode,
    message: string,
  ) {
    super(message);
    this.name = "WebhookRejectedError";
  }
}

export interface WebhookDelivery {
  /** From the webhook URL: which business this endpoint belongs to. */
  readonly businessId: string;
  /** The request body, untouched. */
  readonly rawBody: Buffer;
  /** The `x-paystack-signature` header. */
  readonly signature: string | undefined;
}

export interface ReceivedWebhook {
  readonly eventId: string;
  readonly eventType: string;
  /** True for a retry of an event already stored; nothing new was written. */
  readonly duplicate: boolean;
}

export type ReceivePaystackWebhook = (delivery: WebhookDelivery) => Promise<ReceivedWebhook>;

export interface ReceivePaystackWebhookOptions {
  readonly connections: Pick<PaystackConnections, "verifyWebhook">;
  readonly events: PaystackEventStore;
  /** Hands stored events to the job that posts them to the ledger. */
  readonly queue: Pick<PaystackEventQueue, "enqueue">;
}

/**
 * Accepts one Paystack webhook delivery for a business and stores it, once.
 *
 * Nothing about the event is acted on here: once the row is stored, its id is put on the job
 * queue and the posting worker does the bookkeeping. Keeping the receiver to "verify, store,
 * enqueue" makes it fast (Paystack wants a 200 promptly or it retries) and every retry harmless.
 *
 * The row is written before the job is queued, so a job never points at nothing. If queueing
 * fails, the request fails, Paystack retries, and the retry (a duplicate of a row that is still
 * RECEIVED) queues it again. The worker's recovery sweep is the backstop for the rest.
 *
 * The order is deliberate. The signature is checked first, against the raw bytes, so nothing
 * an attacker sends is parsed or trusted before it is authenticated. Only then is the body
 * read, cross-checked against the business, and stored under its idempotency key.
 *
 * @throws WebhookRejectedError when the delivery must not be stored.
 * @throws PaystackConnectionError NOT_CONNECTED when the business has no Paystack keys.
 */
export function createReceivePaystackWebhook({
  connections,
  events,
  queue,
}: ReceivePaystackWebhookOptions): ReceivePaystackWebhook {
  return async ({ businessId, rawBody, signature }) => {
    if (!(await connections.verifyWebhook(businessId, rawBody, signature))) {
      throw new WebhookRejectedError("SIGNATURE_INVALID", "The webhook signature does not match.");
    }

    // Stored as text, so it has to round-trip exactly or it could never be re-verified.
    if (!isUtf8(rawBody)) {
      throw new WebhookRejectedError("MALFORMED_EVENT", "The body is not UTF-8.");
    }
    const parsed = parseWebhookEvent(rawBody);
    if (!parsed.ok) throw new WebhookRejectedError("MALFORMED_EVENT", parsed.reason);
    const { event } = parsed;

    // Two businesses sharing one Paystack account would see each other's events here.
    // Never file one tenant's payment under another.
    const intendedBusiness = metadataBusinessId(event);
    if (intendedBusiness !== undefined && intendedBusiness !== businessId) {
      throw new WebhookRejectedError(
        "BUSINESS_MISMATCH",
        `Event for business ${intendedBusiness} arrived at the webhook of ${businessId}.`,
      );
    }

    const text = rawBody.toString("utf8");
    const { event: stored, duplicate } = await events.record({
      businessId,
      eventType: event.event,
      idempotencyKey: webhookIdempotencyKey(event, rawBody),
      reference: event.data.reference ?? null,
      rawBody: text,
      // The whole body, including any top-level fields the schema does not model.
      payload: JSON.parse(text) as Prisma.InputJsonValue,
    });

    // Also for a retry while the first copy is still waiting: its job may never have been queued.
    // The job id is the event id, so queueing it again cannot double-process it.
    if (stored.status === PaystackEventStatus.RECEIVED) await queue.enqueue(stored.id);

    return { eventId: stored.id, eventType: stored.eventType, duplicate };
  };
}
