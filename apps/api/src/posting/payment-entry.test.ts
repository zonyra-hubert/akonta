import { EntrySide, JournalSource } from "@akonta/db";
import { entryTotals, parsePostEntryInput } from "@akonta/ledger";
import { describe, expect, it } from "vitest";
import { inMemoryLedger } from "../testing/ledger.js";
import {
  InvalidFeeError,
  paymentIdempotencyKey,
  paymentJournalEntry,
  type SettledPayment,
} from "./payment-entry.js";

const payment: SettledPayment = {
  businessId: "biz_1",
  reference: "akt-mj3k2c1x-9f2c4e7a1b3d5f60a8c2",
  amountPesewas: 2_500,
  feesPesewas: 49,
  occurredAt: new Date("2026-12-11T10:15:22.000Z"),
  channel: "mobile_money",
};

describe("paymentIdempotencyKey", () => {
  it("is derived from the Paystack reference alone", () => {
    expect(paymentIdempotencyKey("akt-123")).toBe("paystack:charge.success:akt-123");
  });
});

describe("paymentJournalEntry", () => {
  it("books the sale gross, the fee as an expense and the net in the Paystack balance", () => {
    const entry = paymentJournalEntry(payment);

    expect(entry).toMatchObject({
      businessId: "biz_1",
      occurredAt: payment.occurredAt,
      source: JournalSource.PAYMENT,
      idempotencyKey: "paystack:charge.success:akt-mj3k2c1x-9f2c4e7a1b3d5f60a8c2",
      description: "Paystack payment akt-mj3k2c1x-9f2c4e7a1b3d5f60a8c2 (mobile money)",
    });
    expect(entry.lines.map(({ accountCode, side, amountPesewas }) => [accountCode, side, amountPesewas])).toEqual([
      ["1010", EntrySide.DEBIT, 2_451],
      ["6100", EntrySide.DEBIT, 49],
      ["4000", EntrySide.CREDIT, 2_500],
    ]);
  });

  it("always balances", () => {
    for (const [amountPesewas, feesPesewas] of [
      [100, 0],
      [100, 99],
      [2_147_483_647, 1],
      [19_500, 380],
    ] as const) {
      const entry = parsePostEntryInput(paymentJournalEntry({ ...payment, amountPesewas, feesPesewas }));
      const totals = entryTotals(entry.lines);
      expect(totals.debitPesewas).toBe(totals.creditPesewas);
      expect(totals.creditPesewas).toBe(amountPesewas);
    }
  });

  it("leaves out the fee line when Paystack charged nothing", () => {
    const entry = paymentJournalEntry({ ...payment, feesPesewas: 0 });
    expect(entry.lines.map((line) => [line.accountCode, line.amountPesewas])).toEqual([
      ["1010", 2_500],
      ["4000", 2_500],
    ]);
  });

  it("refuses a fee that is not less than the payment", () => {
    expect(() => paymentJournalEntry({ ...payment, feesPesewas: 2_500 })).toThrow(InvalidFeeError);
    expect(() => paymentJournalEntry({ ...payment, feesPesewas: 3_000 })).toThrow(
      "Paystack fee of 3000 pesewas is not less than the payment of 2500.",
    );
  });

  it("describes payments without a channel plainly", () => {
    expect(paymentJournalEntry({ ...payment, channel: null }).description).toBe(
      "Paystack payment akt-mj3k2c1x-9f2c4e7a1b3d5f60a8c2",
    );
  });

  it("is accepted by the ledger against the default chart of accounts", async () => {
    const { ledger } = inMemoryLedger("biz_1");
    const { entry, created } = await ledger.postEntry(paymentJournalEntry(payment));

    expect(created).toBe(true);
    expect(entry.lines).toHaveLength(3);
  });

  it("posts once however many times the same payment is booked", async () => {
    const { ledger, repository } = inMemoryLedger("biz_1");
    const first = await ledger.postEntry(paymentJournalEntry(payment));
    const again = await ledger.postEntry(paymentJournalEntry(payment));

    expect(again).toEqual({ entry: first.entry, created: false });
    expect(repository.entries).toHaveLength(1);
  });
});
