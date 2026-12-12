import { PaymentStatus, PaystackEventStatus } from "@akonta/db";
import { describe, expect, it } from "vitest";
import { InMemoryPostingStore, MAX_FAILURE_REASON_LENGTH, clampReason, type PaymentSettlement } from "./posting-store.js";

describe("clampReason", () => {
  it("keeps short reasons and collapses whitespace onto one line", () => {
    expect(clampReason("  Amount\n  mismatch ")).toBe("Amount mismatch");
  });

  it("cuts long reasons to the column size", () => {
    const clamped = clampReason("x".repeat(2_000));
    expect(clamped).toHaveLength(MAX_FAILURE_REASON_LENGTH);
    expect(clamped.endsWith("…")).toBe(true);
  });

  it("never stores an empty reason", () => {
    expect(clampReason("   ")).toBe("Unknown failure.");
  });
});

describe("InMemoryPostingStore", () => {
  const settlement = (eventId: string): PaymentSettlement => ({
    eventId,
    businessId: "biz_1",
    reference: "akt-1",
    amountPesewas: 2_500,
    feesPesewas: 49,
    currency: "GHS",
    channel: "card",
    payerEmail: "ama@example.com",
    paidAt: new Date("2026-12-11T10:15:22Z"),
    journalEntryId: "je_1",
  });

  it("closes an event only while it is RECEIVED", async () => {
    const store = new InMemoryPostingStore();
    store.addEvent({ id: "evt_1", businessId: "biz_1", eventType: "charge.success", reference: "akt-1", payload: {} });

    expect(await store.closeEvent("evt_1", { status: PaystackEventStatus.FAILED, reason: "bad" })).toBe(true);
    expect(await store.closeEvent("evt_1", { status: PaystackEventStatus.IGNORED })).toBe(false);
    expect(store.events[0]).toMatchObject({ status: "FAILED", failureReason: "bad" });
    expect(await store.closeEvent("evt_missing", { status: PaystackEventStatus.IGNORED })).toBe(false);
  });

  it("settles an existing payment without touching its amount", async () => {
    const store = new InMemoryPostingStore();
    store.addEvent({ id: "evt_1", businessId: "biz_1", eventType: "charge.success", reference: "akt-1", payload: {} });
    const pending = store.addPayment({ businessId: "biz_1", reference: "akt-1", amountPesewas: 2_500 });

    const { paymentId } = await store.settlePayment(settlement("evt_1"));

    expect(paymentId).toBe(pending.id);
    expect(store.payments).toHaveLength(1);
    expect(store.payments[0]).toMatchObject({ status: PaymentStatus.SUCCESS, feesPesewas: 49, journalEntryId: "je_1" });
    expect(store.events[0]?.status).toBe(PaystackEventStatus.PROCESSED);
  });

  it("creates the payment when it did not start in Akonta", async () => {
    const store = new InMemoryPostingStore();
    await store.settlePayment(settlement("evt_1"));

    expect(store.payments[0]).toMatchObject({
      businessId: "biz_1",
      reference: "akt-1",
      amountPesewas: 2_500,
      payerEmail: "ama@example.com",
      status: PaymentStatus.SUCCESS,
    });
  });
});
