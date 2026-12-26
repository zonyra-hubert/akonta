import { z } from "zod";

/**
 * Zod schemas for the raw shapes Paystack returns. Each one checks only the fields this server
 * reads (loose objects let everything else through), so an extra field from Paystack is never
 * an outage, while a wrong type on a field we rely on is caught before a tool reports it.
 */

/** Most rows Paystack returns per page for list endpoints. */
export const MAX_PAGE_SIZE = 100;

/** A Paystack timestamp such as "2026-12-11T10:15:22.000Z". Rejects anything Date cannot read. */
export const timestampSchema = z
  .string()
  .max(40)
  .transform((value, ctx) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      ctx.addIssue({ code: "custom", message: "must be an ISO-8601 timestamp" });
      return z.NEVER;
    }
    return date;
  });

/**
 * A whole amount in the currency's minor unit (pesewas for GHS, kobo for NGN). Paystack sends
 * amounts this way, so nothing is ever converted through floating point.
 */
export const minorUnitsSchema = z.number().int("must be a whole number of minor units");

/** Paystack ids are numbers today; accept strings too so a format change is not an outage. */
export const idSchema = z.union([z.number().int().nonnegative(), z.string().min(1).max(100)]).transform(String);

export const currencySchema = z.string().regex(/^[A-Z]{3}$/, "must be an ISO 4217 code");

/** The `meta` Paystack adds to list responses. */
export const pageMetaSchema = z.looseObject({
  page: z.coerce.number().int().positive(),
  pageCount: z.coerce.number().int().nonnegative(),
  total: z.coerce.number().int().nonnegative().optional(),
});

/** One page of a Paystack list, in the shape tools read. */
export interface PaystackPage<T> {
  readonly items: readonly T[];
  readonly page: number;
  /** How many pages there are in all; 0 when the list is empty. */
  readonly pageCount: number;
  /** How many rows match across every page, when Paystack says. */
  readonly total: number | null;
}

/** Text fields Paystack sometimes sends as "" or null; both read as null. */
export const optionalTextSchema = z
  .string()
  .max(500)
  .nullish()
  .transform((value) => (value ? value : null));

/** The customer embedded in a transaction. */
export const embeddedCustomerSchema = z.looseObject({
  id: idSchema.optional(),
  email: z.string().max(320),
  customer_code: z.string().max(100).nullish(),
  first_name: optionalTextSchema,
  last_name: optionalTextSchema,
  phone: optionalTextSchema,
});

export const transactionSchema = z.looseObject({
  id: idSchema,
  reference: z.string().min(1).max(200),
  /** e.g. "success", "failed", "abandoned", "ongoing", "pending", "reversed". */
  status: z.string().min(1).max(30),
  amount: minorUnitsSchema,
  fees: minorUnitsSchema.nullish(),
  currency: currencySchema,
  channel: optionalTextSchema,
  gateway_response: optionalTextSchema,
  paid_at: timestampSchema.nullish(),
  paidAt: timestampSchema.nullish(),
  created_at: timestampSchema.nullish(),
  createdAt: timestampSchema.nullish(),
  customer: embeddedCustomerSchema.nullish(),
});

/** An amount per currency, as the totals endpoint reports it. */
export const currencyAmountSchema = z.looseObject({ currency: currencySchema, amount: minorUnitsSchema });

export const transactionTotalsSchema = z.looseObject({
  total_transactions: z.number().int().nonnegative(),
  total_volume_by_currency: z.array(currencyAmountSchema).default([]),
  pending_transfers_by_currency: z.array(currencyAmountSchema).default([]),
});

export const customerSchema = z.looseObject({
  id: idSchema,
  email: z.string().max(320),
  customer_code: z.string().min(1).max(100),
  first_name: optionalTextSchema,
  last_name: optionalTextSchema,
  phone: optionalTextSchema,
  createdAt: timestampSchema.nullish(),
  created_at: timestampSchema.nullish(),
});

export const balanceSchema = z.looseObject({ currency: currencySchema, balance: minorUnitsSchema });

export const settlementSchema = z.looseObject({
  id: idSchema,
  /** e.g. "success", "processing", "pending" or "failed". */
  status: z.string().min(1).max(30),
  currency: currencySchema,
  /** What was paid out to the bank: the transactions' amounts less their fees. */
  total_amount: minorUnitsSchema,
  total_fees: minorUnitsSchema.nullish(),
  /** The settled transactions' gross amount. */
  total_processed: minorUnitsSchema.nullish(),
  settlement_date: timestampSchema.nullish(),
  createdAt: timestampSchema.nullish(),
});
