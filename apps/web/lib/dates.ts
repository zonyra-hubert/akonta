/**
 * Dates as Ghanaian owners read them. The time zone is pinned: without it, `Intl` uses the
 * server's, and a payment at 23:30 in Accra would show up as the next day on a server in Europe.
 */
const TIME_ZONE = "Africa/Accra";
const LOCALE = "en-GB";

const timeFormat = new Intl.DateTimeFormat(LOCALE, { timeZone: TIME_ZONE, timeStyle: "short" });
const dayFormat = new Intl.DateTimeFormat(LOCALE, { timeZone: TIME_ZONE, day: "numeric", month: "short" });
const dateFormat = new Intl.DateTimeFormat(LOCALE, { timeZone: TIME_ZONE, dateStyle: "medium" });
const calendarDateFormat = new Intl.DateTimeFormat(LOCALE, { timeZone: "UTC", dateStyle: "medium" });
/** Sortable calendar date ("2026-12-16"), for comparing days and years. */
const isoDayFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const DAY_MS = 24 * 60 * 60 * 1000;

/** e.g. "16 Dec 2026, 14:05". */
export function formatDateTime(instant: Date): string {
  return `${dateFormat.format(instant)}, ${timeFormat.format(instant)}`;
}

/** The time of day in Ghana, e.g. "14:05". */
export function formatTime(instant: Date): string {
  return timeFormat.format(instant);
}

/** Today's calendar date in Ghana at `now`, as "2026-12-16". */
export function isoDay(now: Date): string {
  return isoDayFormat.format(now);
}

/**
 * Formats a calendar date ("2026-12-31" becomes "31 Dec 2026"). It is a day, not a moment, so it
 * reads the same everywhere and must not go through a time zone conversion.
 */
export function formatCalendarDate(date: string): string {
  return calendarDateFormat.format(new Date(`${date}T00:00:00.000Z`));
}

/**
 * The shortest label that is still clear at `now`: "Today, 14:05", "Yesterday, 09:30",
 * "3 Dec, 18:00", or with the year once it is a different one.
 */
export function formatRecent(instant: Date, now: Date): string {
  const day = isoDayFormat.format(instant);
  const time = timeFormat.format(instant);
  if (day === isoDayFormat.format(now)) return `Today, ${time}`;
  // Safe as "one calendar day back" because Ghana has no daylight saving.
  if (day === isoDayFormat.format(new Date(now.getTime() - DAY_MS))) return `Yesterday, ${time}`;
  const sameYear = day.slice(0, 4) === isoDayFormat.format(now).slice(0, 4);
  return sameYear ? `${dayFormat.format(instant)}, ${time}` : formatDateTime(instant);
}
