import type { DateRange } from "@akonta/ledger";
import { z } from "zod";

/**
 * Reporting periods the agent can name. Owners ask "how much did I make last week?", and the
 * model is much better at picking a name than at doing calendar arithmetic, so the server does
 * the arithmetic.
 */
export const PERIOD_NAMES = [
  "today",
  "yesterday",
  "this_week",
  "last_week",
  "this_month",
  "last_month",
  "this_year",
  "last_7_days",
  "last_30_days",
  "custom",
] as const;
export type PeriodName = (typeof PERIOD_NAMES)[number];

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A calendar date as "YYYY-MM-DD" that exists (no 31 June, no 29 February 2027). */
export const calendarDateSchema = z
  .string()
  .regex(ISO_DAY, "must be a date written as YYYY-MM-DD")
  .refine(isRealDate, "is not a real calendar date");

/** The period fields a tool's input schema spreads in. */
export const periodFields = {
  period: z
    .enum(PERIOD_NAMES)
    .describe(
      "Which stretch of time, in Ghana time. Weeks start on Monday. this_week, this_month and this_year run up to now; last_week and last_month are the whole previous one; last_7_days and last_30_days include today. Use custom with from (and optionally to) for any other dates.",
    ),
  from: calendarDateSchema.optional().describe("First day, YYYY-MM-DD. Only with period=custom, where it is required."),
  to: calendarDateSchema
    .optional()
    .describe("Last day, YYYY-MM-DD, included. Only with period=custom; defaults to today."),
};

export interface PeriodInput {
  readonly period: PeriodName;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}

/** A named period pinned to dates. */
export interface ResolvedPeriod {
  readonly name: PeriodName;
  /** Half-open: `range.to` itself is not included. */
  readonly range: DateRange;
  /** The first calendar day covered, "2026-12-01". */
  readonly firstDay: string;
  /** The last calendar day covered, included. */
  readonly lastDay: string;
}

/**
 * Checks the fields only make sense together: custom needs `from`, the named periods take
 * neither date, and `from` must not come after `to`. For a schema's `superRefine`.
 */
export function refinePeriod(input: PeriodInput, ctx: z.RefinementCtx): void {
  if (input.period !== "custom") {
    for (const field of ["from", "to"] as const) {
      if (input[field] !== undefined) {
        ctx.addIssue({ code: "custom", path: [field], message: `only allowed with period=custom, not ${input.period}` });
      }
    }
    return;
  }
  if (input.from === undefined) {
    ctx.addIssue({ code: "custom", path: ["from"], message: "is required with period=custom" });
  } else if (input.to !== undefined && input.from > input.to) {
    // ISO dates compare correctly as text.
    ctx.addIssue({ code: "custom", path: ["to"], message: `must not be before from (${input.from})` });
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
const DAYS_PER_WEEK = 7;

/**
 * Pins a period to dates at `now`.
 *
 * Ghana keeps GMT (UTC+0) all year with no daylight saving, so a Ghanaian calendar day is exactly
 * a UTC day and UTC arithmetic is right whatever time zone the server runs in. Periods that
 * include today stop at `now`; a custom period ending in the future still stops at the end of its
 * last day, which simply has nothing posted yet.
 *
 * @throws RangeError for a custom period without `from`; validate with {@link refinePeriod} first.
 */
export function resolvePeriod(input: PeriodInput, now: Date): ResolvedPeriod {
  const range = rangeFor(input, now);
  return {
    name: input.period,
    range,
    firstDay: isoDay(range.from),
    // The last instant inside a half-open range is 1ms before its end; an empty range has none.
    lastDay: isoDay(range.to > range.from ? new Date(range.to.getTime() - 1) : range.from),
  };
}

function rangeFor({ period, from, to }: PeriodInput, now: Date): DateRange {
  const today = startOfDay(now);
  switch (period) {
    case "today":
      return { from: today, to: now };
    case "yesterday":
      return { from: addDays(today, -1), to: today };
    case "this_week":
      return { from: startOfWeek(today), to: now };
    case "last_week": {
      const thisWeek = startOfWeek(today);
      return { from: addDays(thisWeek, -DAYS_PER_WEEK), to: thisWeek };
    }
    case "this_month":
      return { from: startOfMonth(now, 0), to: now };
    case "last_month":
      return { from: startOfMonth(now, -1), to: startOfMonth(now, 0) };
    case "this_year":
      return { from: new Date(Date.UTC(now.getUTCFullYear(), 0, 1)), to: now };
    case "last_7_days":
      return { from: addDays(today, -6), to: now };
    case "last_30_days":
      return { from: addDays(today, -29), to: now };
    case "custom": {
      if (from === undefined) throw new RangeError("A custom period needs a from date");
      const end = to === undefined ? now : addDays(dayStart(to), 1);
      return { from: dayStart(from), to: end };
    }
  }
}

/** Today's calendar date in Ghana at `now`, "2026-12-18". */
export function isoDay(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

function isRealDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00.000Z`);
  // Date rolls 2026-02-30 over to 2 March, so a round trip catches days that do not exist.
  return !Number.isNaN(date.getTime()) && isoDay(date) === value;
}

function dayStart(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

function startOfDay(instant: Date): Date {
  return new Date(Date.UTC(instant.getUTCFullYear(), instant.getUTCMonth(), instant.getUTCDate()));
}

function startOfWeek(day: Date): Date {
  // getUTCDay() counts from Sunday = 0; shift it so Monday = 0.
  return addDays(day, -((day.getUTCDay() + 6) % DAYS_PER_WEEK));
}

function startOfMonth(instant: Date, offset: number): Date {
  // Date.UTC rolls month -1 over to December of the year before.
  return new Date(Date.UTC(instant.getUTCFullYear(), instant.getUTCMonth() + offset, 1));
}

function addDays(instant: Date, days: number): Date {
  return new Date(instant.getTime() + days * DAY_MS);
}
