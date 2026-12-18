import { z } from "zod";
import { money, moneySchema } from "../money.js";
import { PERIOD_NAMES, calendarDateSchema, periodFields, refinePeriod, resolvePeriod } from "../periods.js";
import { defineTool } from "../tool.js";

const input = z.object(periodFields).strict().superRefine(refinePeriod);

const output = z
  .object({
    period: z.enum(PERIOD_NAMES),
    first_day: calendarDateSchema,
    last_day: calendarDateSchema,
    /** When the figure was read; periods that include today only count up to this moment. */
    as_of: z.iso.datetime(),
    revenue: moneySchema,
  })
  .strict();

/**
 * Net revenue from the ledger for one period. Reads the books rather than the payments table, so
 * it counts every sale however it was recorded and nets off refunds.
 */
export const getRevenue = defineTool({
  name: "get_revenue",
  description:
    "Net revenue the business earned in a period, read from its double-entry ledger: sales less refunds and corrections, so it can be negative. Paystack sales count at their full amount (Paystack's fees are an expense, not a reduction in revenue). Pending or failed payments are not revenue. Returns the exact days covered. Call it once per period; to compare two periods, call it twice.",
  input,
  output,
  async run(args, { businessId, now, data }) {
    const period = resolvePeriod(args, now);
    const pesewas = await data.revenue(businessId, period.range);
    return {
      period: period.name,
      first_day: period.firstDay,
      last_day: period.lastDay,
      as_of: now.toISOString(),
      revenue: money(pesewas),
    };
  },
});
