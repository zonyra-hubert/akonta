import { InvalidDateRangeError } from "./errors.js";

/**
 * A span of time for a report, half-open: `from` is included and `to` is not. Back-to-back
 * ranges (yesterday, today) therefore never count an entry twice or miss one.
 */
export interface DateRange {
  readonly from: Date;
  readonly to: Date;
}

/**
 * Checks that a range is usable before it reaches a query, where an invalid or backwards one
 * would quietly report zero.
 *
 * An empty range (`from` equal to `to`) is allowed: at the stroke of midnight, "today so far"
 * is one.
 *
 * @throws InvalidDateRangeError if either date is invalid or `from` is after `to`.
 */
export function assertDateRange({ from, to }: DateRange): void {
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw new InvalidDateRangeError("both ends must be valid dates");
  }
  if (from > to) {
    throw new InvalidDateRangeError(`it starts (${from.toISOString()}) after it ends (${to.toISOString()})`);
  }
}

/** True when `instant` falls inside the half-open range. */
export function isWithin(instant: Date, { from, to }: DateRange): boolean {
  return instant >= from && instant < to;
}
