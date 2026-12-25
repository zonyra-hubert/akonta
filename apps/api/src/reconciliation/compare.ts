import { ReconciliationIssueKind } from "@akonta/db";
import { formatGhs, sumPesewas } from "@akonta/ledger";
import type { PaystackSettlement, PaystackSettlementTransaction } from "@akonta/paystack";

/** A Paystack settlement together with every transaction it paid out. */
export interface SettlementWithTransactions {
  readonly settlement: PaystackSettlement;
  readonly transactions: readonly PaystackSettlementTransaction[];
}

/**
 * A Paystack payment as the ledger booked it: the lines of its journal entry, summed per
 * account. These come from the journal itself, not the payments table, so a payment row that
 * says SUCCESS but was never posted still counts as missing.
 */
export interface BookedPayment {
  readonly reference: string;
  /** Credited to sales revenue: what the payer paid. */
  readonly grossPesewas: number;
  /** Debited to payment processing fees. */
  readonly feesPesewas: number;
  /** When the entry says the payment happened. */
  readonly occurredAt: Date;
}

/** Something that does not add up, ready to be stored as a reconciliation issue. */
export interface ReconciliationFinding {
  readonly kind: ReconciliationIssueKind;
  readonly reference: string | null;
  readonly settlementId: string | null;
  readonly ledgerPesewas: number | null;
  readonly paystackPesewas: number | null;
  readonly detail: string;
}

export interface CompareInput {
  readonly settlements: readonly SettlementWithTransactions[];
  /** The ledger's bookings for every reference that appears in `settlements`. */
  readonly booked: ReadonlyMap<string, BookedPayment>;
  /**
   * Booked payments old enough that Paystack should have settled them by now. Any of these in
   * no settlement is flagged NOT_SETTLED.
   */
  readonly dueForSettlement: readonly BookedPayment[];
}

export interface Comparison {
  readonly findings: readonly ReconciliationFinding[];
  readonly settlementsChecked: number;
  /** Distinct settled transactions compared against the ledger. */
  readonly transactionsChecked: number;
}

/** Paystack's status for a transaction that was paid; only these are expected in the ledger. */
const PAID_STATUS = "success";

/**
 * Compares Paystack's settlements with the ledger and lists every mismatch.
 *
 * Pure and deterministic: the same input always gives the same findings in the same order
 * (settlement by settlement, then the unsettled payments by reference), so a run can be
 * re-done and compared, and the rules can be unit-tested without Paystack or Postgres.
 *
 * Checks, all in exact pesewas with no tolerance:
 * - each settlement pays out its transactions' amounts less their fees;
 * - each paid transaction is booked, at the same gross amount and the same fee;
 * - each booked payment due for settlement appears in some settlement.
 *
 * A transaction that appears in more than one settlement is compared once.
 */
export function compareSettlements({ settlements, booked, dueForSettlement }: CompareInput): Comparison {
  const findings: ReconciliationFinding[] = [];
  const settledReferences = new Set<string>();

  for (const { settlement, transactions } of settlements) {
    const totalFinding = checkSettlementTotal(settlement, transactions);
    if (totalFinding) findings.push(totalFinding);

    for (const transaction of transactions) {
      if (transaction.status !== PAID_STATUS || settledReferences.has(transaction.reference)) continue;
      settledReferences.add(transaction.reference);
      findings.push(...checkTransaction(settlement.id, transaction, booked.get(transaction.reference)));
    }
  }

  const unsettled = dueForSettlement
    .filter((payment) => !settledReferences.has(payment.reference))
    .sort((a, b) => a.reference.localeCompare(b.reference));
  for (const payment of unsettled) findings.push(notSettled(payment));

  return { findings, settlementsChecked: settlements.length, transactionsChecked: settledReferences.size };
}

/** Settled = Σ(amount − fees) over the settlement's transactions. */
function checkSettlementTotal(
  settlement: PaystackSettlement,
  transactions: readonly PaystackSettlementTransaction[],
): ReconciliationFinding | null {
  const expected = sumPesewas(transactions.map((t) => t.amountPesewas - t.feesPesewas));
  if (expected === settlement.netPesewas) return null;
  return {
    kind: ReconciliationIssueKind.SETTLEMENT_TOTAL_MISMATCH,
    reference: null,
    settlementId: settlement.id,
    ledgerPesewas: null,
    paystackPesewas: settlement.netPesewas,
    detail:
      `Paystack settlement ${settlement.id} paid out ${formatGhs(settlement.netPesewas)}, but its ` +
      `${transactions.length} transaction(s) less fees come to ${formatGhs(expected)}.`,
  };
}

function checkTransaction(
  settlementId: string,
  transaction: PaystackSettlementTransaction,
  booking: BookedPayment | undefined,
): ReconciliationFinding[] {
  const { reference, amountPesewas, feesPesewas } = transaction;
  if (!booking) {
    return [
      {
        kind: ReconciliationIssueKind.MISSING_IN_LEDGER,
        reference,
        settlementId,
        ledgerPesewas: null,
        paystackPesewas: amountPesewas,
        detail: `Paystack settled payment ${reference} for ${formatGhs(amountPesewas)}, but it is not in the books.`,
      },
    ];
  }

  const findings: ReconciliationFinding[] = [];
  if (booking.grossPesewas !== amountPesewas) {
    findings.push({
      kind: ReconciliationIssueKind.AMOUNT_MISMATCH,
      reference,
      settlementId,
      ledgerPesewas: booking.grossPesewas,
      paystackPesewas: amountPesewas,
      detail:
        `Payment ${reference} is booked as ${formatGhs(booking.grossPesewas)}, ` +
        `but Paystack settled ${formatGhs(amountPesewas)}.`,
    });
  }
  if (booking.feesPesewas !== feesPesewas) {
    findings.push({
      kind: ReconciliationIssueKind.FEE_MISMATCH,
      reference,
      settlementId,
      ledgerPesewas: booking.feesPesewas,
      paystackPesewas: feesPesewas,
      detail:
        `Payment ${reference} has a Paystack fee of ${formatGhs(booking.feesPesewas)} in the books, ` +
        `but Paystack charged ${formatGhs(feesPesewas)}.`,
    });
  }
  return findings;
}

function notSettled(payment: BookedPayment): ReconciliationFinding {
  return {
    kind: ReconciliationIssueKind.NOT_SETTLED,
    reference: payment.reference,
    settlementId: null,
    ledgerPesewas: payment.grossPesewas,
    paystackPesewas: null,
    detail:
      `Payment ${payment.reference} for ${formatGhs(payment.grossPesewas)} is in the books ` +
      `but Paystack has not settled it yet.`,
  };
}
