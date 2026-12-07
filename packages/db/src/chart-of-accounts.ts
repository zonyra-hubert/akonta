import { AccountType, type Prisma } from "./generated/client.js";

/** A row of the chart of accounts before it belongs to a business. */
export interface AccountTemplate {
  readonly code: string;
  readonly name: string;
  readonly type: AccountType;
  /** System accounts are posted to automatically and cannot be archived by the owner. */
  readonly isSystem: boolean;
}

/**
 * Codes of the accounts the application posts to by itself, so services refer to
 * `SYSTEM_ACCOUNT_CODES.SALES_REVENUE` instead of a bare "4000".
 */
export const SYSTEM_ACCOUNT_CODES = {
  CASH: "1000",
  PAYSTACK_BALANCE: "1010",
  BANK: "1020",
  ACCOUNTS_RECEIVABLE: "1100",
  OWNER_EQUITY: "3000",
  SALES_REVENUE: "4000",
  PAYMENT_FEES: "6100",
} as const;

export type SystemAccountKey = keyof typeof SYSTEM_ACCOUNT_CODES;

/**
 * Starter chart of accounts for a small Ghanaian business selling through Paystack.
 *
 * Numbering follows the usual convention: 1xxx assets, 2xxx liabilities, 3xxx equity,
 * 4xxx revenue, 5xxx-6xxx expenses. Owners can add accounts around these later.
 */
export const DEFAULT_CHART_OF_ACCOUNTS: readonly AccountTemplate[] = [
  { code: SYSTEM_ACCOUNT_CODES.CASH, name: "Cash on hand", type: AccountType.ASSET, isSystem: true },
  // Money Paystack has collected but not yet settled to the bank.
  { code: SYSTEM_ACCOUNT_CODES.PAYSTACK_BALANCE, name: "Paystack balance", type: AccountType.ASSET, isSystem: true },
  { code: SYSTEM_ACCOUNT_CODES.BANK, name: "Bank account", type: AccountType.ASSET, isSystem: true },
  { code: SYSTEM_ACCOUNT_CODES.ACCOUNTS_RECEIVABLE, name: "Accounts receivable", type: AccountType.ASSET, isSystem: true },
  { code: "2000", name: "Accounts payable", type: AccountType.LIABILITY, isSystem: false },
  // VAT, NHIL and GETFund levies collected on behalf of GRA.
  { code: "2100", name: "Taxes payable", type: AccountType.LIABILITY, isSystem: false },
  { code: SYSTEM_ACCOUNT_CODES.OWNER_EQUITY, name: "Owner's equity", type: AccountType.EQUITY, isSystem: true },
  { code: "3100", name: "Owner's drawings", type: AccountType.EQUITY, isSystem: false },
  { code: SYSTEM_ACCOUNT_CODES.SALES_REVENUE, name: "Sales revenue", type: AccountType.REVENUE, isSystem: true },
  { code: "5000", name: "Cost of goods sold", type: AccountType.EXPENSE, isSystem: false },
  { code: "6000", name: "Operating expenses", type: AccountType.EXPENSE, isSystem: false },
  { code: SYSTEM_ACCOUNT_CODES.PAYMENT_FEES, name: "Payment processing fees", type: AccountType.EXPENSE, isSystem: true },
];

/**
 * Builds `createMany` rows that give a business the default chart of accounts.
 *
 * @example
 * await db.account.createMany({ data: defaultAccountsFor(business.id) });
 */
export function defaultAccountsFor(businessId: string): Prisma.AccountCreateManyInput[] {
  return DEFAULT_CHART_OF_ACCOUNTS.map((template) => ({ businessId, ...template }));
}
