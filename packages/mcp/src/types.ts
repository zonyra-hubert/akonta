/**
 * The records this server reads from Paystack, in the shape tools report them. Amounts stay in
 * the currency's minor unit (pesewas for GHS) as whole numbers.
 */

/** Who paid, as embedded in a transaction. */
export interface PaystackCustomerSummary {
  readonly email: string;
  /** Paystack's customer code, e.g. "CUS_xnxdt6s1zg1f4nx". */
  readonly code: string | null;
  /** First and last name joined, or null when Paystack has neither. */
  readonly name: string | null;
}

export interface PaystackTransaction {
  readonly id: string;
  readonly reference: string;
  readonly status: string;
  readonly currency: string;
  /** What the payer was charged, in minor units. */
  readonly amountMinor: number;
  /** Paystack's fee in minor units; null when Paystack has not reported one (e.g. unpaid). */
  readonly feesMinor: number | null;
  /** e.g. "card", "mobile_money", "bank". */
  readonly channel: string | null;
  /** Paystack's short explanation, e.g. "Approved" or "Declined". */
  readonly gatewayResponse: string | null;
  readonly paidAt: Date | null;
  readonly createdAt: Date | null;
  readonly customer: PaystackCustomerSummary | null;
}

export interface CurrencyAmount {
  readonly currency: string;
  readonly amountMinor: number;
}

/** What the totals endpoint reports for a period. */
export interface PaystackTransactionTotals {
  /** Transactions of every status in the period. */
  readonly transactionCount: number;
  /** Successful volume per currency. */
  readonly volume: readonly CurrencyAmount[];
  /** Money collected but not yet paid out, per currency. */
  readonly pendingPayout: readonly CurrencyAmount[];
}
