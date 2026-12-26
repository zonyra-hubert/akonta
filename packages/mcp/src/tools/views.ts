import { isoDate, money, optionalMoney } from "../format.js";
import type { PaystackCustomer, PaystackSettlement, PaystackTransaction } from "../types.js";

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

export function customerView(customer: PaystackCustomer) {
  return {
    email: customer.email,
    code: customer.code,
    name: customer.name,
    phone: customer.phone,
    createdAt: isoDate(customer.createdAt),
  };
}

export function settlementView(settlement: PaystackSettlement) {
  return {
    id: settlement.id,
    status: settlement.status,
    net: money(settlement.netMinor, settlement.currency),
    fees: optionalMoney(settlement.feesMinor, settlement.currency),
    gross: optionalMoney(settlement.grossMinor, settlement.currency),
    settledAt: isoDate(settlement.settledAt),
  };
}
