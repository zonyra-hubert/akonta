import { describe, expect, it } from "vitest";
import { parseChargeSuccess, type ParseChargeResult } from "./charge.js";
import { MAX_TRANSACTION_PESEWAS } from "./client.js";

function chargeEvent(data: Record<string, unknown> = {}) {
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
      customer: { email: "Ama@Example.com" },
      ...data,
    },
  };
}

function reasonOf(result: ParseChargeResult): string {
  if (result.ok) throw new Error("expected the charge to be refused");
  return result.reason;
}

describe("parseChargeSuccess", () => {
  it("reads a paid transaction, keeping amounts in pesewas", () => {
    expect(parseChargeSuccess(chargeEvent())).toEqual({
      ok: true,
      charge: {
        reference: "akt-mj3k2c1x-9f2c4e7a1b3d5f60a8c2",
        transactionId: "4099260516",
        amountPesewas: 2_500,
        feesPesewas: 49,
        currency: "GHS",
        channel: "mobile_money",
        paidAt: new Date("2026-12-11T10:15:22.000Z"),
        customerEmail: "ama@example.com",
        mode: "test",
      },
    });
  });

  it("treats a missing or null fee as zero", () => {
    const { fees: _fees, ...withoutFees } = chargeEvent().data;
    const missing = parseChargeSuccess({ event: "charge.success", data: withoutFees });
    const nulled = parseChargeSuccess(chargeEvent({ fees: null }));

    expect(missing.ok && missing.charge.feesPesewas).toBe(0);
    expect(nulled.ok && nulled.charge.feesPesewas).toBe(0);
  });

  it("falls back to paidAt, then to null, for the payment time", () => {
    const camel = parseChargeSuccess(chargeEvent({ paid_at: undefined, paidAt: "2026-12-12T08:00:00Z" }));
    const none = parseChargeSuccess(chargeEvent({ paid_at: null }));

    expect(camel.ok && camel.charge.paidAt).toEqual(new Date("2026-12-12T08:00:00Z"));
    expect(none.ok && none.charge.paidAt).toBeNull();
  });

  it("accepts string transaction ids and events without one", () => {
    const stringId = parseChargeSuccess(chargeEvent({ id: "trx_123" }));
    const noId = parseChargeSuccess(chargeEvent({ id: undefined }));

    expect(stringId.ok && stringId.charge.transactionId).toBe("trx_123");
    expect(noId.ok && noId.charge.transactionId).toBeNull();
  });

  it("normalises empty optional fields to null", () => {
    const result = parseChargeSuccess(
      chargeEvent({ channel: "", customer: { email: "  " }, domain: undefined }),
    );
    expect(result.ok && result.charge).toMatchObject({ channel: null, customerEmail: null, mode: null });
  });

  it("tolerates a missing customer and extra Paystack fields", () => {
    const result = parseChargeSuccess(
      chargeEvent({ customer: null, authorization: { bank: "MTN" }, log: null, split: {} }),
    );
    expect(result.ok && result.charge.customerEmail).toBeNull();
  });

  it("refuses other event types", () => {
    expect(reasonOf(parseChargeSuccess({ ...chargeEvent(), event: "transfer.success" }))).toBe(
      "Expected charge.success, got transfer.success.",
    );
  });

  it("refuses bodies that are not webhook events", () => {
    const bodies = [null, "charge.success", 42, { data: {} }, { event: 1, data: {} }, { event: "charge.success" }];
    for (const body of bodies) {
      expect(reasonOf(parseChargeSuccess(body))).toBe("Not a Paystack webhook event.");
    }
  });

  it("refuses a charge whose own status is not success", () => {
    expect(reasonOf(parseChargeSuccess(chargeEvent({ status: "failed" })))).toMatch(/^data\.status:/);
  });

  it.each([
    ["a fractional amount", { amount: 25.5 }, "data.amount"],
    ["a zero amount", { amount: 0 }, "data.amount"],
    ["a negative amount", { amount: -100 }, "data.amount"],
    ["an amount as a string", { amount: "2500" }, "data.amount"],
    ["an amount too large to store", { amount: MAX_TRANSACTION_PESEWAS + 1 }, "data.amount"],
    ["negative fees", { fees: -1 }, "data.fees"],
    ["fractional fees", { fees: 0.5 }, "data.fees"],
    ["a lower-case currency", { currency: "ghs" }, "data.currency"],
    ["a missing currency", { currency: undefined }, "data.currency"],
    ["a missing reference", { reference: undefined }, "data.reference"],
    ["an empty reference", { reference: "" }, "data.reference"],
    ["an unreadable paid_at", { paid_at: "yesterday" }, "data.paid_at"],
  ])("refuses %s, naming the field", (_label, override, path) => {
    expect(reasonOf(parseChargeSuccess(chargeEvent(override)))).toMatch(new RegExp(`^${path}:`));
  });

  it("refuses a data payload that is not an object", () => {
    expect(reasonOf(parseChargeSuccess({ event: "charge.success", data: [] }))).toMatch(/^data:/);
    expect(reasonOf(parseChargeSuccess({ event: "charge.success", data: null }))).toMatch(/^data:/);
  });
});
