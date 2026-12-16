import { PaymentStatus } from "@akonta/db";
import { describe, expect, it } from "vitest";
import { channelName } from "./channel";
import { toRecentPayment, type PaymentRow } from "./recent-payments";

const createdAt = new Date("2026-12-16T09:00:00.000Z");
const paidAt = new Date("2026-12-16T09:04:00.000Z");

function row(overrides: Partial<PaymentRow> = {}): PaymentRow {
  return {
    id: "pay_1",
    reference: "akt-1",
    status: PaymentStatus.SUCCESS,
    amountPesewas: 2_500,
    channel: "mobile_money",
    payerEmail: "kofi@example.com",
    paidAt,
    createdAt,
    customer: { name: "Kofi Boateng" },
    ...overrides,
  };
}

describe("toRecentPayment", () => {
  it("shows a paid payment by customer, channel and time paid", () => {
    expect(toRecentPayment(row())).toEqual({
      id: "pay_1",
      reference: "akt-1",
      status: "SUCCESS",
      amountPesewas: 2_500,
      payer: "Kofi Boateng",
      channel: "Mobile money",
      at: paidAt,
    });
  });

  it("falls back to the payer's email, then to nobody", () => {
    expect(toRecentPayment(row({ customer: null })).payer).toBe("kofi@example.com");
    expect(toRecentPayment(row({ customer: null, payerEmail: null })).payer).toBeNull();
  });

  it("dates an unpaid payment by when it was started", () => {
    const pending = toRecentPayment(row({ status: PaymentStatus.PENDING, paidAt: null, channel: null }));
    expect(pending).toMatchObject({ at: createdAt, channel: null });
  });
});

describe("channelName", () => {
  it.each([
    ["card", "Card"],
    ["mobile_money", "Mobile money"],
    ["bank_transfer", "Bank transfer"],
    ["ussd", "USSD"],
    ["qr", "QR code"],
    ["some_new_channel", "Some new channel"],
  ])("names %s", (code, name) => {
    expect(channelName(code)).toBe(name);
  });
});
