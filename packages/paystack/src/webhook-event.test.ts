import { describe, expect, it } from "vitest";
import { metadataBusinessId, parseWebhookEvent, webhookIdempotencyKey } from "./webhook-event.js";

/** A trimmed charge.success body shaped like Paystack's test-mode deliveries. */
const chargeSuccess = {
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
  },
};
const body = JSON.stringify(chargeSuccess);

function parsed(input: unknown) {
  const result = parseWebhookEvent(JSON.stringify(input));
  if (!result.ok) throw new Error(result.reason);
  return result.event;
}

describe("parseWebhookEvent", () => {
  it("parses a charge.success body and keeps fields it does not model", () => {
    const event = parsed(chargeSuccess);
    expect(event.event).toBe("charge.success");
    expect(event.data).toMatchObject({ id: 4_099_260_516, reference: chargeSuccess.data.reference, domain: "test" });
    expect(event.data.amount).toBe(2_500);
    expect(event.data.customer).toEqual({ email: "ama@example.com" });
  });

  it("accepts the raw bytes as well as a string", () => {
    expect(parseWebhookEvent(Buffer.from(body))).toEqual(parseWebhookEvent(body));
  });

  it("accepts events without an id or reference", () => {
    expect(parsed({ event: "paymentrequest.pending", data: {} }).data).toEqual({});
  });

  it.each([
    ["invalid JSON", "{not json", /not valid JSON/],
    ["a JSON array", "[]", /body/],
    ["a missing event name", JSON.stringify({ data: {} }), /^event:/],
    ["an event name that is not dotted", JSON.stringify({ event: "success", data: {} }), /^event:/],
    ["an upper-case event name", JSON.stringify({ event: "Charge.Success", data: {} }), /^event:/],
    ["missing data", JSON.stringify({ event: "charge.success" }), /^data:/],
    ["data that is not an object", JSON.stringify({ event: "charge.success", data: "x" }), /^data:/],
    ["a negative id", JSON.stringify({ event: "charge.success", data: { id: -1 } }), /^data\.id:/],
    ["an empty reference", JSON.stringify({ event: "charge.success", data: { reference: "" } }), /^data\.reference:/],
    ["an unknown domain", JSON.stringify({ event: "charge.success", data: { domain: "staging" } }), /^data\.domain:/],
  ])("rejects %s with a reason", (_label, input, reason) => {
    const result = parseWebhookEvent(input);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(reason);
  });
});

describe("webhookIdempotencyKey", () => {
  it("names the event by type and object id", () => {
    expect(webhookIdempotencyKey(parsed(chargeSuccess), body)).toBe("charge.success:id:4099260516");
  });

  it("is identical for a retried delivery", () => {
    expect(webhookIdempotencyKey(parsed(chargeSuccess), body)).toBe(
      webhookIdempotencyKey(parsed(chargeSuccess), Buffer.from(body)),
    );
  });

  it("differs between event types about the same transaction", () => {
    const refund = { ...chargeSuccess, event: "refund.processed" };
    expect(webhookIdempotencyKey(parsed(refund), JSON.stringify(refund))).not.toBe(
      webhookIdempotencyKey(parsed(chargeSuccess), body),
    );
  });

  it("falls back to the reference when there is no id", () => {
    const event = { event: "transfer.success", data: { reference: "trf-0001" } };
    expect(webhookIdempotencyKey(parsed(event), JSON.stringify(event))).toBe("transfer.success:ref:trf-0001");
  });

  it("falls back to a hash of the body when there is neither", () => {
    const raw = JSON.stringify({ event: "paymentrequest.pending", data: { note: "a" } });
    const other = JSON.stringify({ event: "paymentrequest.pending", data: { note: "b" } });
    const key = webhookIdempotencyKey(parsed(JSON.parse(raw)), raw);
    expect(key).toMatch(/^paymentrequest\.pending:sha256:[0-9a-f]{64}$/);
    expect(webhookIdempotencyKey(parsed(JSON.parse(raw)), raw)).toBe(key);
    expect(webhookIdempotencyKey(parsed(JSON.parse(other)), other)).not.toBe(key);
  });
});

describe("metadataBusinessId", () => {
  const withMetadata = (metadata: unknown) => parsed({ event: "charge.success", data: { metadata } });

  it("reads the business id we attached at initialise time", () => {
    expect(metadataBusinessId(parsed(chargeSuccess))).toBe("biz_1");
  });

  it.each([
    ["absent", undefined],
    ["null", null],
    ["an empty string (Paystack's default)", ""],
    ["an object without our key", { cart_id: 7 }],
    ["a non-string id", { akonta_business_id: 42 }],
    ["an empty id", { akonta_business_id: "" }],
  ])("is undefined when metadata is %s", (_label, metadata) => {
    expect(metadataBusinessId(withMetadata(metadata))).toBeUndefined();
  });
});
