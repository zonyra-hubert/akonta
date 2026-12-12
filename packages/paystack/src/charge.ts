import { z } from "zod";
import { MAX_TRANSACTION_PESEWAS } from "./client.js";

/** The webhook event that confirms a transaction was paid. */
export const CHARGE_SUCCESS_EVENT = "charge.success";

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

/**
 * The `data` of a `charge.success` webhook: the paid transaction. Only the fields we book are
 * checked; Paystack sends many more (authorization, log, split…) and they pass through.
 *
 * Paystack sends amounts in the currency's subunit, so for GHS `amount` and `fees` are already
 * integer pesewas and are never converted.
 */
export const chargeSuccessDataSchema = z.looseObject({
  /** Paystack's transaction id. */
  id: z.union([z.number().int().nonnegative(), z.string().min(1).max(100)]).optional(),
  reference: z.string().min(1).max(100),
  /** Anything but "success" here means the event and its data disagree; never book it. */
  status: z.literal("success", { error: "must be \"success\" for a charge.success event" }),
  amount: z
    .number()
    .int("must be a whole number of pesewas")
    .positive("must be greater than zero")
    .max(MAX_TRANSACTION_PESEWAS),
  currency: z.string().regex(/^[A-Z]{3}$/, "must be an ISO 4217 code"),
  /** Paystack's charge. Null or missing on some channels and in older test events. */
  fees: z
    .number()
    .int("must be a whole number of pesewas")
    .nonnegative("cannot be negative")
    .nullish(),
  channel: z.string().max(50).nullish(),
  paid_at: timestampSchema.nullish(),
  /** Some payloads use camelCase for the same timestamp. */
  paidAt: timestampSchema.nullish(),
  domain: z.enum(["test", "live"]).optional(),
  customer: z.looseObject({ email: z.string().max(254).nullish() }).nullish(),
});

/** A successful Paystack charge, in the shape Akonta books it. */
export interface PaystackCharge {
  readonly reference: string;
  /** Paystack's transaction id, as text, when the event carries one. */
  readonly transactionId: string | null;
  /** What the payer paid, in the currency's subunit (pesewas for GHS). */
  readonly amountPesewas: number;
  /** Paystack's fee, in the same unit. 0 when Paystack sent none. */
  readonly feesPesewas: number;
  readonly currency: string;
  /** e.g. "card" or "mobile_money". */
  readonly channel: string | null;
  /** When the payer paid, if Paystack said. */
  readonly paidAt: Date | null;
  /** Lower-cased. */
  readonly customerEmail: string | null;
  readonly mode: "test" | "live" | null;
}

export type ParseChargeResult =
  | { readonly ok: true; readonly charge: PaystackCharge }
  | { readonly ok: false; readonly reason: string };

/**
 * Reads the paid transaction out of a `charge.success` webhook body (the parsed JSON, already
 * signature-checked). Returns a reason instead of throwing, because a body we cannot book is
 * an expected outcome to record, not a crash.
 */
export function parseChargeSuccess(event: unknown): ParseChargeResult {
  const envelope = z.object({ event: z.string(), data: z.unknown() }).safeParse(event);
  if (!envelope.success) return { ok: false, reason: "Not a Paystack webhook event." };
  if (envelope.data.event !== CHARGE_SUCCESS_EVENT) {
    return { ok: false, reason: `Expected ${CHARGE_SUCCESS_EVENT}, got ${envelope.data.event}.` };
  }

  const parsed = chargeSuccessDataSchema.safeParse(envelope.data.data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = ["data", ...(issue?.path ?? [])].join(".");
    return { ok: false, reason: `${path}: ${issue?.message ?? "invalid"}` };
  }

  const data = parsed.data;
  return {
    ok: true,
    charge: {
      reference: data.reference,
      transactionId: data.id === undefined ? null : String(data.id),
      amountPesewas: data.amount,
      feesPesewas: data.fees ?? 0,
      currency: data.currency,
      channel: data.channel || null,
      paidAt: data.paid_at ?? data.paidAt ?? null,
      customerEmail: data.customer?.email?.trim().toLowerCase() || null,
      mode: data.domain ?? null,
    },
  };
}
