import { z } from "zod";

/** Most rows Paystack returns per page for list endpoints. */
export const MAX_PAGE_SIZE = 100;

/** A Paystack timestamp such as "2026-12-11T10:15:22.000Z". Rejects anything Date cannot read. */
const timestampSchema = z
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

/** Whole pesewas. Paystack sends amounts in the currency's subunit, so nothing is converted. */
const pesewasSchema = z.number().int("must be a whole number of pesewas");

/** Paystack ids are numbers today; accept strings too so a format change is not an outage. */
const idSchema = z.union([z.number().int().nonnegative(), z.string().min(1).max(100)]).transform(String);

/** The `meta` Paystack adds to list responses. */
export const pageMetaSchema = z.looseObject({
  page: z.coerce.number().int().positive(),
  pageCount: z.coerce.number().int().nonnegative(),
  total: z.coerce.number().int().nonnegative().optional(),
});

/** A raw settlement as Paystack lists it. Only the fields we reconcile are checked. */
export const settlementSchema = z.looseObject({
  id: idSchema,
  /** e.g. "success", "processing", "pending" or "failed". */
  status: z.string().min(1).max(30),
  currency: z.string().regex(/^[A-Z]{3}$/, "must be an ISO 4217 code"),
  /** What was paid out to the bank: the transactions' amounts less their fees. */
  total_amount: pesewasSchema,
  total_fees: pesewasSchema.nullish(),
  /** The transactions' gross amount. */
  total_processed: pesewasSchema.nullish(),
  settlement_date: timestampSchema.nullish(),
  createdAt: timestampSchema.nullish(),
});

/** A raw transaction inside a settlement. */
export const settlementTransactionSchema = z.looseObject({
  id: idSchema.optional(),
  reference: z.string().min(1).max(100),
  status: z.string().min(1).max(30),
  amount: pesewasSchema,
  fees: pesewasSchema.nullish(),
  currency: z.string().regex(/^[A-Z]{3}$/, "must be an ISO 4217 code"),
  channel: z.string().max(50).nullish(),
  paid_at: timestampSchema.nullish(),
  paidAt: timestampSchema.nullish(),
});

/** A Paystack payout of collected money to the merchant's bank, in the shape Akonta reads. */
export interface PaystackSettlement {
  readonly id: string;
  readonly status: string;
  readonly currency: string;
  /** Paid out to the bank, in pesewas. */
  readonly netPesewas: number;
  /** Paystack's fees on the settled transactions, in pesewas; null when Paystack sent none. */
  readonly feesPesewas: number | null;
  /** The settled transactions' gross amount, in pesewas; null when Paystack sent none. */
  readonly grossPesewas: number | null;
  /** When the money was (or will be) paid out. */
  readonly settledAt: Date | null;
}

/** One payment included in a settlement. */
export interface PaystackSettlementTransaction {
  readonly reference: string;
  readonly status: string;
  readonly currency: string;
  /** What the payer paid, in pesewas. */
  readonly amountPesewas: number;
  /** Paystack's fee, in pesewas; 0 when Paystack sent none. */
  readonly feesPesewas: number;
  readonly channel: string | null;
  readonly paidAt: Date | null;
}

/** One page of a Paystack list. */
export interface PaystackPage<T> {
  readonly items: readonly T[];
  readonly page: number;
  /** How many pages there are in all; 0 when the list is empty. */
  readonly pageCount: number;
}

export const pageOptionsSchema = z.object({
  page: z.number().int().positive().default(1),
  perPage: z.number().int().positive().max(MAX_PAGE_SIZE).default(MAX_PAGE_SIZE),
});

export type PageOptions = z.input<typeof pageOptionsSchema>;

export const listSettlementsInputSchema = pageOptionsSchema
  .extend({
    /** Settlements on or after this moment. */
    from: z.date(),
    /** Settlements on or before this moment. */
    to: z.date(),
  })
  .refine((input) => input.from.getTime() <= input.to.getTime(), {
    message: "from must not be after to",
    path: ["from"],
  });

export type ListSettlementsInput = z.input<typeof listSettlementsInputSchema>;

export function toSettlement(raw: z.output<typeof settlementSchema>): PaystackSettlement {
  return {
    id: raw.id,
    status: raw.status,
    currency: raw.currency,
    netPesewas: raw.total_amount,
    feesPesewas: raw.total_fees ?? null,
    grossPesewas: raw.total_processed ?? null,
    settledAt: raw.settlement_date ?? raw.createdAt ?? null,
  };
}

export function toSettlementTransaction(
  raw: z.output<typeof settlementTransactionSchema>,
): PaystackSettlementTransaction {
  return {
    reference: raw.reference,
    status: raw.status,
    currency: raw.currency,
    amountPesewas: raw.amount,
    feesPesewas: raw.fees ?? 0,
    channel: raw.channel || null,
    paidAt: raw.paid_at ?? raw.paidAt ?? null,
  };
}
