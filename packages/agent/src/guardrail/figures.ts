import { dateMatchers } from "./date-figures.js";
import { moneyMatchers } from "./money-figures.js";
import { numberMatchers } from "./number-figures.js";
import { spellOutToDigits } from "./number-words.js";

/**
 * Finds every figure an answer states, so each can be checked against what the tools returned.
 *
 * Reading is deliberately greedy: a figure in a form we do not understand is still reported (and
 * then fails the check) rather than slipping past unread.
 */

/** What a figure says, independent of how it was written: "GHS 1,250" and "1250 cedis" are equal. */
export type FigureValue =
  /** `pesewas` is null when the amount is not a whole number of pesewas, which no book holds. */
  | { readonly kind: "money"; readonly pesewas: number | null }
  /** A calendar date; null for a part that was left out. Not checked to exist. */
  | { readonly kind: "date"; readonly year: number | null; readonly month: number; readonly day: number | null }
  /** A time of day in Ghana, to the minute. */
  | { readonly kind: "time"; readonly minuteOfDay: number }
  /** A plain number: a count, a number of days, a year. */
  | { readonly kind: "number"; readonly value: number; readonly looksLikeMoney: boolean }
  /** A form no tool returns as a figure. */
  | { readonly kind: "other"; readonly what: "currency" | "percentage" | "reference" | "numeral" };

export type Figure = FigureValue & {
  /** As written in the normalized text, for telling the model what was wrong. */
  readonly text: string;
  /** Where it starts in the normalized text. */
  readonly index: number;
};

/** One way of writing figures: a global pattern and what a match means. */
export interface FigureMatcher {
  readonly pattern: RegExp;
  read(match: RegExpExecArray): readonly FigureValue[];
}

/**
 * Tried in order, each on what the ones before left over: the most specific forms come first, so
 * the 250 in "GHS 250" is never also read as a count.
 */
const MATCHERS: readonly FigureMatcher[] = [...moneyMatchers, ...dateMatchers, ...numberMatchers];

/**
 * Stands in for text already read. Not a letter, digit, space or punctuation, so nothing can
 * match across it.
 */
export const CONSUMED = "\uFFFC";

/**
 * Puts text in the one form the readers expect: compatibility characters unified (full-width
 * digits, non-breaking spaces, "½"), Markdown emphasis dropped, runs of spaces collapsed (as the
 * prompt does to names) and number words as digits.
 */
export function normalizeText(text: string): string {
  return spellOutToDigits(text.normalize("NFKC").replace(/[*`]/g, "").replace(/[^\S\n]+/g, " "));
}

/** Every figure in `text`, in reading order. Expects text from {@link normalizeText}. */
export function extractFigures(text: string): Figure[] {
  const figures: Figure[] = [];
  let remaining = blankListMarkers(text);
  for (const { pattern, read } of MATCHERS) {
    for (const match of remaining.matchAll(pattern)) {
      const values = read(match);
      figures.push(...values.map((value) => ({ ...value, text: match[0].trim(), index: match.index })));
    }
    // Same length, so an index in `remaining` is always an index in `text`.
    remaining = remaining.replace(pattern, (written) => CONSUMED.repeat(written.length));
  }
  return figures.sort((a, b) => a.index - b.index);
}

/**
 * Blanks the "1.", "2."... of a numbered list, which number the lines and claim nothing. Only
 * markers that count up from 1 qualify, so "500. " at the start of a line is still a figure.
 */
function blankListMarkers(text: string): string {
  let expected = 1;
  return text.replace(/^([ \t]*)(\d{1,2})[.)](?=\s)/gm, (marker: string, _indent: string, digits: string) => {
    const number = Number(digits);
    if (number !== 1 && number !== expected) return marker;
    expected = number + 1;
    return CONSUMED.repeat(marker.length);
  });
}
