import { EntrySide } from "@akonta/db";
import { describe, expect, it } from "vitest";
import { bookingFromLines, referenceFromKey } from "./reconciliation-store.js";

const AT = new Date("2026-12-02T09:00:00.000Z");

describe("referenceFromKey", () => {
  it("reads the reference out of a payment's idempotency key", () => {
    expect(referenceFromKey("paystack:charge.success:akt-abc123")).toBe("akt-abc123");
  });

  it.each([null, "", "manual:2026-12-01", "paystack:charge.success:", "paystack:refund:akt-abc123"])(
    "returns null for %j",
    (key) => {
      expect(referenceFromKey(key)).toBeNull();
    },
  );
});

describe("bookingFromLines", () => {
  it("reads the gross from sales revenue and the fee from processing fees", () => {
    const booking = bookingFromLines("akt-abc123", AT, [
      { accountCode: "1010", side: EntrySide.DEBIT, amountPesewas: 29_118 },
      { accountCode: "6100", side: EntrySide.DEBIT, amountPesewas: 882 },
      { accountCode: "4000", side: EntrySide.CREDIT, amountPesewas: 30_000 },
    ]);
    expect(booking).toEqual({ reference: "akt-abc123", grossPesewas: 30_000, feesPesewas: 882, occurredAt: AT });
  });

  it("reads a fee of 0 when the entry has no fee line", () => {
    const booking = bookingFromLines("akt-abc123", AT, [
      { accountCode: "1010", side: EntrySide.DEBIT, amountPesewas: 30_000 },
      { accountCode: "4000", side: EntrySide.CREDIT, amountPesewas: 30_000 },
    ]);
    expect(booking.feesPesewas).toBe(0);
  });

  it("nets lines on the same account against each other", () => {
    const booking = bookingFromLines("akt-abc123", AT, [
      { accountCode: "4000", side: EntrySide.CREDIT, amountPesewas: 30_000 },
      { accountCode: "4000", side: EntrySide.DEBIT, amountPesewas: 5_000 },
      { accountCode: "6100", side: EntrySide.DEBIT, amountPesewas: 900 },
      { accountCode: "6100", side: EntrySide.CREDIT, amountPesewas: 18 },
      { accountCode: "1010", side: EntrySide.DEBIT, amountPesewas: 24_118 },
    ]);
    expect(booking).toMatchObject({ grossPesewas: 25_000, feesPesewas: 882 });
  });
});
