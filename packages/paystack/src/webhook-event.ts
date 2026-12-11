import { createHash } from "node:crypto";
import { z } from "zod";

/**
 * The parts of a Paystack webhook every event shares. Paystack sends
 * `{ "event": "charge.success", "data": { … } }`, and `data` differs per event type, so only
 * the fields we route and deduplicate on are checked; everything else passes through
 * untouched and is stored as received.
 */
export const paystackWebhookEventSchema = z.object({
  /** Dotted, lower-case names such as `charge.success` or `transfer.failed`. */
  event: z
    .string()
    .max(100)
    .regex(/^[a-z_]+(\.[a-z_]+)+$/, "Not a Paystack event name"),
  data: z.looseObject({
    /** Paystack's id for the object the event is about (a transaction id for charges). */
    id: z.union([z.number().int().nonnegative(), z.string().min(1).max(100)]).optional(),
    reference: z.string().min(1).max(100).optional(),
    /** Which Paystack environment produced the event. */
    domain: z.enum(["test", "live"]).optional(),
    /** Whatever we passed at initialise time. Paystack sends "" or null when there was none. */
    metadata: z.unknown().optional(),
  }),
});

export type PaystackWebhookEvent = z.infer<typeof paystackWebhookEventSchema>;

export type ParseWebhookResult =
  | { readonly ok: true; readonly event: PaystackWebhookEvent }
  | { readonly ok: false; readonly reason: string };

/**
 * Parses a webhook body. Call it only after the signature checks out: until then the body is
 * attacker-controlled and not worth the work.
 */
export function parseWebhookEvent(rawBody: Uint8Array | string): ParseWebhookResult {
  const text = typeof rawBody === "string" ? rawBody : Buffer.from(rawBody).toString("utf8");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, reason: "The body is not valid JSON." };
  }
  const parsed = paystackWebhookEventSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, reason: `${issue?.path.join(".") || "body"}: ${issue?.message ?? "invalid"}` };
  }
  return { ok: true, event: parsed.data };
}

/**
 * A key that is the same for every delivery of one event and different for every other event.
 *
 * Paystack retries a webhook until it gets a 200, re-sending the same event, so receiving it
 * twice must change nothing. Events carry no id of their own, but an event type happens at
 * most once per object (a transaction succeeds once), so `<event>:<object id>` names it.
 * Without an id we fall back to the reference, and without either to a hash of the body,
 * which still matches byte-for-byte retries.
 */
export function webhookIdempotencyKey(event: PaystackWebhookEvent, rawBody: Uint8Array | string): string {
  const { id, reference } = event.data;
  if (id !== undefined) return `${event.event}:id:${id}`;
  if (reference !== undefined) return `${event.event}:ref:${reference}`;
  return `${event.event}:sha256:${createHash("sha256").update(rawBody).digest("hex")}`;
}

/**
 * The business id we put in `metadata.akonta_business_id` when initialising, if the event
 * carries one. A hint for cross-checking only: it says which tenant the payment was started
 * for, but the signature is what proves who sent the event.
 */
export function metadataBusinessId(event: PaystackWebhookEvent): string | undefined {
  const { metadata } = event.data;
  if (typeof metadata !== "object" || metadata === null) return undefined;
  const value = (metadata as Record<string, unknown>).akonta_business_id;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}
