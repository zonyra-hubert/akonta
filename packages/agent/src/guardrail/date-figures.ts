import type { FigureMatcher, FigureValue } from "./figures.js";
import { WORD_START } from "./numerals.js";

/**
 * Calendar dates and times of day. Dates are read as Ghanaians write them, so 05/12/2026 is
 * 5 December. A part the answer leaves out ("18 December", "December 2026") is null.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** Capitalized only, so "may 5 customers" is not the 5th of May. Takes the dot of "Dec. 18", not a full stop. */
const MONTH = String.raw`(?<month>Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?:\.(?=\s+\d))?`;
const ORDINAL = "(?:st|nd|rd|th)?";
const TO = String.raw`\s*(?:-|–|—|to|and|until|through)\s*`;
const YEAR = String.raw`(?:,?\s+(?<year>\d{4})(?!\d))?`;

const isoDate: FigureMatcher = {
  pattern: new RegExp(String.raw`${WORD_START}(\d{4})-(\d{2})-(\d{2})(?![\p{L}\p{N}])`, "gu"),
  read: ([, year, month, day]) => [date(year, Number(month), day)],
};

/** "18 December 2026", "18th of Dec", "14 to 18 December". */
const dayFirst: FigureMatcher = {
  pattern: new RegExp(
    String.raw`${WORD_START}(?:(?<from>\d{1,2})${ORDINAL}${TO})?(?<day>\d{1,2})${ORDINAL}(?:\s+of)?\s+${MONTH}(?!\p{L})${YEAR}`,
    "gu",
  ),
  read: ({ groups }) => dayRange(groups!, groups!.from, groups!.day),
};

/** "December 18, 2026", "Dec 14-18". */
const monthFirst: FigureMatcher = {
  pattern: new RegExp(
    String.raw`${WORD_START}${MONTH}\s+(?<day>\d{1,2})${ORDINAL}(?![\p{L}\p{N}])(?:${TO}(?<to>\d{1,2})${ORDINAL}(?![\p{L}\p{N}]))?${YEAR}`,
    "gu",
  ),
  read: ({ groups }) => dayRange(groups!, groups!.day, groups!.to),
};

const monthAndYear: FigureMatcher = {
  pattern: new RegExp(String.raw`${WORD_START}${MONTH},?\s+(?<year>\d{4})(?!\d)`, "gu"),
  read: ({ groups }) => [date(groups!.year, monthNumber(groups!.month!), undefined)],
};

const slashed: FigureMatcher = {
  pattern: new RegExp(String.raw`${WORD_START}(\d{1,2})/(\d{1,2})/(\d{4}|\d{2})(?![\p{L}\p{N}/])`, "gu"),
  read: ([, day, month, year]) => [date(year!.length === 2 ? `20${year}` : year, Number(month), day)],
};

/** "14:30", "2:30 pm", "8am". */
const timeOfDay: FigureMatcher = {
  pattern: new RegExp(
    String.raw`(?<![\p{L}\p{N}:.,])(?:(?<hour>\d{1,2}):(?<minute>\d{2})(?::\d{2})?(?:\s?(?<half>[ap])\.?m\b)?|(?<bareHour>\d{1,2})\s?(?<bareHalf>[ap])\.?m\b)(?![\p{N}:])`,
    "giu",
  ),
  read: ({ groups }) => [
    time(Number(groups!.hour ?? groups!.bareHour), Number(groups!.minute ?? 0), groups!.half ?? groups!.bareHalf),
  ],
};

export const dateMatchers: readonly FigureMatcher[] = [isoDate, dayFirst, monthFirst, monthAndYear, slashed, timeOfDay];

function dayRange(groups: Record<string, string | undefined>, ...days: (string | undefined)[]): FigureValue[] {
  const month = monthNumber(groups.month!);
  return days.flatMap((day) => (day === undefined ? [] : [date(groups.year, month, day)]));
}

function date(year: string | undefined, month: number, day: string | undefined): FigureValue {
  return { kind: "date", year: year === undefined ? null : Number(year), month, day: day === undefined ? null : Number(day) };
}

function monthNumber(name: string): number {
  return MONTHS.indexOf(name.slice(0, 3) as (typeof MONTHS)[number]) + 1;
}

function time(hour: number, minute: number, half: string | undefined): FigureValue {
  const isPm = half?.toLowerCase() === "p";
  const hour24 = half === undefined ? hour : (hour % 12) + (isPm ? 12 : 0);
  return { kind: "time", minuteOfDay: hour24 * 60 + minute };
}
