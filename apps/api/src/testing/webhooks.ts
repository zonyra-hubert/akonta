import { computeWebhookSignature } from "@akonta/paystack";
import { TEST_SECRET_KEY } from "./paystack.js";

/** A charge.success body like Paystack's test mode sends, with overridable data fields. */
export function chargeSuccessEvent(data: Record<string, unknown> = {}) {
  return {
    event: "charge.success",
    data: {
      id: 4_099_260_516,
      domain: "test",
      status: "success",
      reference: "akt-mj3k2c1x-9f2c4e7a1b3d5f60a8c2",
      amount: 2_500,
      currency: "GHS",
      channel: "mobile_money",
      fees: 49,
      paid_at: "2026-12-11T10:15:22.000Z",
      metadata: { akonta_business_id: "biz_1" },
      customer: { email: "ama@example.com" },
      ...data,
    },
  };
}

/**
 * The raw body and the signature Paystack would send for it, signed with `secretKey`.
 * Objects are serialised; strings and buffers are sent (and signed) byte-for-byte.
 */
export function signedDelivery(event: unknown, secretKey: string = TEST_SECRET_KEY) {
  const rawBody = Buffer.isBuffer(event)
    ? event
    : Buffer.from(typeof event === "string" ? event : JSON.stringify(event));
  return { rawBody, signature: computeWebhookSignature(rawBody, secretKey) };
}
