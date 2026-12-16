import type { DateRange } from "@akonta/ledger";

/** The spans the dashboard reports on, in display order. */
export const PERIOD_KEYS = ["today", "week", "month"] as const;
export type PeriodKey = (typeof PERIOD_KEYS)[number];

export interface Period {
  /** From the start of the period up to now. */
  readonly current: DateRange;
  /** The same stretch of the period before, so a half-finished day meets half a day. */
  readonly previous: DateRange;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const DAYS_PER_WEEK = 7;

/** First instants of the current period and of the one before it. */
interface PeriodStarts {
  readonly current: Date;
  readonly previous: Date;
}

/**
 * Works out the dashboard's periods at a given moment.
 *
 * Ghana keeps GMT (UTC+0) all year with no daylight saving, so a Ghanaian calendar day is
 * exactly a UTC day and UTC date arithmetic is correct whatever time zone the server runs in.
 * Weeks start on Monday.
 */
export function dashboardPeriods(now: Date): Readonly<Record<PeriodKey, Period>> {
  return {
    today: periodAt(now, dayStarts(now)),
    week: periodAt(now, weekStarts(now)),
    month: periodAt(now, monthStarts(now)),
  };
}

function periodAt(now: Date, starts: PeriodStarts): Period {
  const elapsedMs = now.getTime() - starts.current.getTime();
  // A shorter previous month (31 March against February) must not run into the current one.
  const previousEndMs = Math.min(starts.previous.getTime() + elapsedMs, starts.current.getTime());
  return {
    current: { from: starts.current, to: now },
    previous: { from: starts.previous, to: new Date(previousEndMs) },
  };
}

function dayStarts(now: Date): PeriodStarts {
  const current = startOfDay(now);
  return { current, previous: addDays(current, -1) };
}

function weekStarts(now: Date): PeriodStarts {
  // getUTCDay() counts from Sunday = 0; shift it so Monday = 0.
  const daysSinceMonday = (now.getUTCDay() + 6) % DAYS_PER_WEEK;
  const current = addDays(startOfDay(now), -daysSinceMonday);
  return { current, previous: addDays(current, -DAYS_PER_WEEK) };
}

function monthStarts(now: Date): PeriodStarts {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  // Date.UTC rolls month -1 over to December of the year before.
  return { current: new Date(Date.UTC(year, month, 1)), previous: new Date(Date.UTC(year, month - 1, 1)) };
}

function startOfDay(instant: Date): Date {
  return new Date(Date.UTC(instant.getUTCFullYear(), instant.getUTCMonth(), instant.getUTCDate()));
}

function addDays(instant: Date, days: number): Date {
  return new Date(instant.getTime() + days * DAY_MS);
}
