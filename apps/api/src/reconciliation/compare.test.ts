import { ReconciliationIssueKind } from "@akonta/db";
import type { PaystackSettlement, PaystackSettlementTransaction } from "@akonta/paystack";
import { describe, expect, it } from "vitest";
import { compareSettlements, type BookedPayment, type SettlementWithTransactions } from "./compare.js";

const DAY = new Date("2026-12-02T09:00:00.000Z");

function transaction(reference: string, amountPesewas: number, feesPesewas: number, status = "success"): PaystackSettlementTransaction {
  return { reference, status, currency: "GHS", amountPesewas, feesPesewas, channel: "mobile_money", paidAt: DAY };
}

/** A settlement whose payout matches its transactions unless `netPesewas` says otherwise. */
function settlement(
  id: string,
  transactions: PaystackSettlementTransaction[],
  netPesewas = transactions.reduce((sum, t) => sum + t.amountPesewas - t.feesPesewas, 0),
): SettlementWithTransactions {
  const s: PaystackSettlement = {
    id,
    status: "success",
    currency: "GHS",
    netPesewas,
    feesPesewas: null,
    grossPesewas: null,
    settledAt: new Date("2026-12-03T00:00:00.000Z"),
  };
  return { settlement: s, transactions };
}

function booked(reference: string, grossPesewas: number, feesPesewas: number): BookedPayment {
  return { reference, grossPesewas, feesPesewas, occurredAt: DAY };
}

function bookings(...payments: BookedPayment[]): Map<string, BookedPayment> {
  return new Map(payments.map((p) => [p.reference, p]));
}

describe("compareSettlements", () => {
  it("finds nothing when every settled payment is booked exactly", () => {
    const result = compareSettlements({
      settlements: [settlement("st_1", [transaction("akt-aaa111", 30_000, 882), transaction("akt-bbb222", 20_000, 588)])],
      booked: bookings(booked("akt-aaa111", 30_000, 882), booked("akt-bbb222", 20_000, 588)),
      dueForSettlement: [booked("akt-aaa111", 30_000, 882)],
    });
    expect(result).toEqual({ findings: [], settlementsChecked: 1, transactionsChecked: 2 });
  });

  it("flags a settled payment the books do not have", () => {
    const { findings } = compareSettlements({
      settlements: [settlement("st_1", [transaction("akt-aaa111", 30_000, 882)])],
      booked: new Map(),
      dueForSettlement: [],
    });
    expect(findings).toEqual([
      {
        kind: ReconciliationIssueKind.MISSING_IN_LEDGER,
        reference: "akt-aaa111",
        settlementId: "st_1",
        ledgerPesewas: null,
        paystackPesewas: 30_000,
        detail: "Paystack settled payment akt-aaa111 for GHS 300.00, but it is not in the books.",
      },
    ]);
  });

  it("flags a gross amount that differs by a single pesewa", () => {
    const { findings } = compareSettlements({
      settlements: [settlement("st_1", [transaction("akt-aaa111", 30_000, 882)])],
      booked: bookings(booked("akt-aaa111", 29_999, 882)),
      dueForSettlement: [],
    });
    expect(findings).toEqual([
      expect.objectContaining({
        kind: ReconciliationIssueKind.AMOUNT_MISMATCH,
        ledgerPesewas: 29_999,
        paystackPesewas: 30_000,
        detail: "Payment akt-aaa111 is booked as GHS 299.99, but Paystack settled GHS 300.00.",
      }),
    ]);
  });

  it("flags a fee that differs, including a fee the books left out", () => {
    const { findings } = compareSettlements({
      settlements: [settlement("st_1", [transaction("akt-aaa111", 30_000, 882)])],
      booked: bookings(booked("akt-aaa111", 30_000, 0)),
      dueForSettlement: [],
    });
    expect(findings).toEqual([
      expect.objectContaining({
        kind: ReconciliationIssueKind.FEE_MISMATCH,
        reference: "akt-aaa111",
        ledgerPesewas: 0,
        paystackPesewas: 882,
      }),
    ]);
  });

  it("reports both an amount and a fee difference on the same payment", () => {
    const { findings } = compareSettlements({
      settlements: [settlement("st_1", [transaction("akt-aaa111", 30_000, 882)])],
      booked: bookings(booked("akt-aaa111", 25_000, 735)),
      dueForSettlement: [],
    });
    expect(findings.map((f) => f.kind)).toEqual([
      ReconciliationIssueKind.AMOUNT_MISMATCH,
      ReconciliationIssueKind.FEE_MISMATCH,
    ]);
  });

  it("flags a settlement whose payout is not its transactions less fees", () => {
    const { findings } = compareSettlements({
      settlements: [settlement("st_1", [transaction("akt-aaa111", 30_000, 882)], 28_000)],
      booked: bookings(booked("akt-aaa111", 30_000, 882)),
      dueForSettlement: [],
    });
    expect(findings).toEqual([
      {
        kind: ReconciliationIssueKind.SETTLEMENT_TOTAL_MISMATCH,
        reference: null,
        settlementId: "st_1",
        ledgerPesewas: null,
        paystackPesewas: 28_000,
        detail: "Paystack settlement st_1 paid out GHS 280.00, but its 1 transaction(s) less fees come to GHS 291.18.",
      },
    ]);
  });

  it("flags a payout with no transactions behind it", () => {
    const { findings, transactionsChecked } = compareSettlements({
      settlements: [settlement("st_1", [], 5_000)],
      booked: new Map(),
      dueForSettlement: [],
    });
    expect(findings.map((f) => f.kind)).toEqual([ReconciliationIssueKind.SETTLEMENT_TOTAL_MISMATCH]);
    expect(transactionsChecked).toBe(0);
  });

  it("flags booked payments due for settlement that no settlement includes, by reference", () => {
    const { findings } = compareSettlements({
      settlements: [settlement("st_1", [transaction("akt-aaa111", 30_000, 882)])],
      booked: bookings(booked("akt-aaa111", 30_000, 882)),
      dueForSettlement: [booked("akt-zzz999", 10_000, 294), booked("akt-aaa111", 30_000, 882), booked("akt-mmm555", 5_000, 147)],
    });
    expect(findings).toEqual([
      expect.objectContaining({ kind: ReconciliationIssueKind.NOT_SETTLED, reference: "akt-mmm555", ledgerPesewas: 5_000 }),
      expect.objectContaining({
        kind: ReconciliationIssueKind.NOT_SETTLED,
        reference: "akt-zzz999",
        settlementId: null,
        paystackPesewas: null,
        detail: "Payment akt-zzz999 for GHS 100.00 is in the books but Paystack has not settled it yet.",
      }),
    ]);
  });

  it("does not expect transactions that were not paid to be booked", () => {
    const result = compareSettlements({
      settlements: [settlement("st_1", [transaction("akt-rev000", 10_000, 0, "reversed")], 10_000)],
      booked: new Map(),
      dueForSettlement: [],
    });
    expect(result.findings).toEqual([]);
    expect(result.transactionsChecked).toBe(0);
  });

  it("compares a transaction listed in two settlements only once", () => {
    const tx = transaction("akt-aaa111", 30_000, 882);
    const result = compareSettlements({
      settlements: [settlement("st_1", [tx]), settlement("st_2", [tx])],
      booked: new Map(),
      dueForSettlement: [],
    });
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({ kind: ReconciliationIssueKind.MISSING_IN_LEDGER, settlementId: "st_1" });
    expect(result).toMatchObject({ settlementsChecked: 2, transactionsChecked: 1 });
  });

  it("lists findings settlement by settlement, in the order Paystack gave them", () => {
    const { findings } = compareSettlements({
      settlements: [
        settlement("st_2", [transaction("akt-bbb222", 20_000, 588)]),
        settlement("st_1", [transaction("akt-aaa111", 30_000, 882)], 1),
      ],
      booked: bookings(booked("akt-aaa111", 30_000, 882)),
      dueForSettlement: [],
    });
    expect(findings.map((f) => [f.kind, f.settlementId])).toEqual([
      [ReconciliationIssueKind.MISSING_IN_LEDGER, "st_2"],
      [ReconciliationIssueKind.SETTLEMENT_TOTAL_MISMATCH, "st_1"],
    ]);
  });

  it("finds nothing at all in an empty period", () => {
    expect(compareSettlements({ settlements: [], booked: new Map(), dueForSettlement: [] })).toEqual({
      findings: [],
      settlementsChecked: 0,
      transactionsChecked: 0,
    });
  });
});
