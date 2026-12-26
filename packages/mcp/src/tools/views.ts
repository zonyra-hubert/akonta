import { isoDate, money, optionalMoney } from "../format.js";
import type { PaystackTransaction } from "../types.js";

/** A transaction as tools report it: amounts as Money, dates as ISO strings. */
export function transactionView(transaction: PaystackTransaction) {
  return {
    id: transaction.id,
    reference: transaction.reference,
    status: transaction.status,
    amount: money(transaction.amountMinor, transaction.currency),
    fees: optionalMoney(transaction.feesMinor, transaction.currency),
    channel: transaction.channel,
    gatewayResponse: transaction.gatewayResponse,
    paidAt: isoDate(transaction.paidAt),
    createdAt: isoDate(transaction.createdAt),
    customer: transaction.customer,
  };
}
