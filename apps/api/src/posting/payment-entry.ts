import { EntrySide, JournalSource, SYSTEM_ACCOUNT_CODES } from "@akonta/db";
import type { PostEntryInput } from "@akonta/ledger";

/** What the ledger needs to know about a payment Paystack has confirmed. */
export interface SettledPayment {
  readonly businessId: string;
  readonly reference: string;
  /** What the payer paid, in pesewas. */
  readonly amountPesewas: number;
  /** Paystack's fee, in pesewas; 0 when there was none. */
  readonly feesPesewas: number;
  /** When the payer paid. */
  readonly occurredAt: Date;
  /** e.g. "mobile_money". Only used to describe the entry. */
  readonly channel: string | null;
}

/** The fee is not smaller than the payment, so there is nothing left to put in the balance. */
export class InvalidFeeError extends Error {
  constructor(
    readonly amountPesewas: number,
    readonly feesPesewas: number,
  ) {
    super(`Paystack fee of ${feesPesewas} pesewas is not less than the payment of ${amountPesewas}.`);
    this.name = "InvalidFeeError";
  }
}

/**
 * The ledger idempotency key for a payment. One per Paystack reference, so however many times
 * the job runs for a payment (retries, a re-sent webhook, a recovery sweep) it books it once.
 */
export function paymentIdempotencyKey(reference: string): string {
  return `paystack:charge.success:${reference}`;
}

/**
 * Describes a confirmed Paystack payment as one balanced journal entry.
 *
 * Paystack keeps its fee and settles the rest later, so the sale is booked gross and the fee
 * as an expense, and only the net lands in the Paystack balance until the payout:
 *
 *   DR 1010 Paystack balance          amount - fees
 *   DR 6100 Payment processing fees   fees            (omitted when 0)
 *       CR 4000 Sales revenue         amount
 *
 * Revenue is the full price the customer paid, which is what owners mean by "how much did I
 * sell", and the fee stays visible as a cost instead of quietly shrinking revenue.
 *
 * @throws InvalidFeeError when the fee is not less than the amount.
 */
export function paymentJournalEntry(payment: SettledPayment): PostEntryInput {
  const { amountPesewas, feesPesewas, reference } = payment;
  if (feesPesewas >= amountPesewas) throw new InvalidFeeError(amountPesewas, feesPesewas);

  const lines: PostEntryInput["lines"] = [
    {
      accountCode: SYSTEM_ACCOUNT_CODES.PAYSTACK_BALANCE,
      side: EntrySide.DEBIT,
      amountPesewas: amountPesewas - feesPesewas,
      memo: "Held by Paystack until settlement",
    },
  ];
  if (feesPesewas > 0) {
    lines.push({
      accountCode: SYSTEM_ACCOUNT_CODES.PAYMENT_FEES,
      side: EntrySide.DEBIT,
      amountPesewas: feesPesewas,
      memo: "Paystack fee",
    });
  }
  lines.push({
    accountCode: SYSTEM_ACCOUNT_CODES.SALES_REVENUE,
    side: EntrySide.CREDIT,
    amountPesewas,
  });

  return {
    businessId: payment.businessId,
    occurredAt: payment.occurredAt,
    description: describePayment(reference, payment.channel),
    source: JournalSource.PAYMENT,
    idempotencyKey: paymentIdempotencyKey(reference),
    lines,
  };
}

/** e.g. "Paystack payment akt-123 (mobile money)". */
function describePayment(reference: string, channel: string | null): string {
  const via = channel ? ` (${channel.replaceAll("_", " ")})` : "";
  return `Paystack payment ${reference}${via}`;
}
