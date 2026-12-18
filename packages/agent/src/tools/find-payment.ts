import { PaymentStatus } from "@akonta/db";
import { z } from "zod";
import type { FoundPayment, PaymentQuery } from "../data-source.js";
import { cediAmountSchema, money, moneySchema } from "../money.js";
import { PERIOD_NAMES, calendarDateSchema, periodFields, refinePeriod, resolvePeriod } from "../periods.js";
import { defineTool } from "../tool.js";

export const MAX_PAYMENTS_FOUND = 20;

/** Statuses as the model writes them; the database's enum is upper-case. */
const STATUSES = ["pending", "success", "failed", "abandoned", "reversed"] as const;
type Status = (typeof STATUSES)[number];

const STATUS_TO_DB: Readonly<Record<Status, PaymentStatus>> = {
  pending: PaymentStatus.PENDING,
  success: PaymentStatus.SUCCESS,
  failed: PaymentStatus.FAILED,
  abandoned: PaymentStatus.ABANDONED,
  reversed: PaymentStatus.REVERSED,
};

const STATUS_FROM_DB = Object.fromEntries(
  STATUSES.map((status) => [STATUS_TO_DB[status], status]),
) as Readonly<Record<PaymentStatus, Status>>;

const search = (description: string) => z.string().trim().min(1).max(100).optional().describe(description);

const input = z
  .object({
    reference: search("The exact Paystack transaction reference, e.g. AKN-1A2B3C."),
    payer: search("Part of the payer's customer name or email, any case."),
    amount_ghs: cediAmountSchema
      .optional()
      .describe("The exact amount charged, in cedis, e.g. 150 or 19.99. Not the amount after fees."),
    status: z
      .enum(STATUSES)
      .optional()
      .describe("success means the money arrived; pending ones were started but not finished."),
    period: periodFields.period.optional().describe(`When it was paid (or started, if never paid). ${periodFields.period.description}`),
    from: periodFields.from,
    to: periodFields.to,
    limit: z.number().int().min(1).max(MAX_PAYMENTS_FOUND).default(5).describe("Most payments to return."),
  })
  .strict()
  .superRefine(({ period, from, to }, ctx) => {
    if (period !== undefined) {
      refinePeriod({ period, from, to }, ctx);
      return;
    }
    for (const [field, value] of [["from", from], ["to", to]] as const) {
      if (value !== undefined) {
        ctx.addIssue({ code: "custom", path: [field], message: "needs period=custom" });
      }
    }
  });

const paymentOutput = z
  .object({
    reference: z.string(),
    status: z.enum(STATUSES),
    amount: moneySchema,
    fees: moneySchema,
    /** amount less fees: what reaches the business's Paystack balance. */
    net: moneySchema,
    channel: z.string().nullable(),
    customer: z.string().nullable(),
    payer_email: z.string().nullable(),
    invoice_number: z.string().nullable(),
    paid_at: z.iso.datetime().nullable(),
    started_at: z.iso.datetime(),
  })
  .strict();

const output = z
  .object({
    /** The days searched, when a period was given. */
    period: z
      .object({ name: z.enum(PERIOD_NAMES), first_day: calendarDateSchema, last_day: calendarDateSchema })
      .strict()
      .nullable(),
    payments: z.array(paymentOutput),
    /** Every matching payment, including any beyond the limit. */
    total_count: z.number().int().nonnegative(),
  })
  .strict();

/** Looks up Paystack payments by reference, payer, amount, status or date. */
export const findPayment = defineTool({
  name: "find_payment",
  description:
    "Searches the business's Paystack payments, newest first. Every filter given must match: reference (exact), payer (part of a name or email), amount_ghs (exact amount charged), status, and a period. With no filters it lists the latest payments. Each payment shows its status, amount, Paystack fee, net amount, channel, payer, the invoice it paid if any, and when it was paid. Use it to check whether a particular customer or transaction has paid; use get_revenue, not a sum of payments, for revenue.",
  input,
  output,
  async run(args, { businessId, now, data }) {
    const period = args.period === undefined ? null : resolvePeriod({ ...args, period: args.period }, now);
    const query: PaymentQuery = {
      ...(args.reference === undefined ? {} : { reference: args.reference }),
      ...(args.payer === undefined ? {} : { payer: args.payer }),
      ...(args.amount_ghs === undefined ? {} : { amountPesewas: args.amount_ghs }),
      ...(args.status === undefined ? {} : { status: STATUS_TO_DB[args.status] }),
      ...(period === null ? {} : { range: period.range }),
      limit: args.limit,
    };
    const page = await data.findPayments(businessId, query);
    return {
      period: period === null ? null : { name: period.name, first_day: period.firstDay, last_day: period.lastDay },
      payments: page.payments.map(describePayment),
      total_count: page.totalCount,
    };
  },
});

function describePayment(payment: FoundPayment): z.input<typeof paymentOutput> {
  return {
    reference: payment.reference,
    status: STATUS_FROM_DB[payment.status],
    amount: money(payment.amountPesewas),
    fees: money(payment.feesPesewas),
    net: money(payment.amountPesewas - payment.feesPesewas),
    channel: payment.channel,
    customer: payment.customerName,
    payer_email: payment.payerEmail,
    invoice_number: payment.invoiceNumber,
    paid_at: payment.paidAt?.toISOString() ?? null,
    started_at: payment.createdAt.toISOString(),
  };
}
