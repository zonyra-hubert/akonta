import { isDenialOfAskedFigure } from "./denials.js";
import type { Evidence } from "./evidence.js";
import { CONSUMED, extractFigures, normalizeText, type Figure } from "./figures.js";

/**
 * The guardrail's verdict on an answer. `unsupported` lists the figures no tool returned, as
 * written and without repeats; the answer may only be shown when it is empty.
 */
export interface AnswerCheck {
  readonly grounded: boolean;
  readonly unsupported: readonly string[];
}

/**
 * Checks that every figure in an answer came from a tool result.
 *
 * It compares values, not wording, so "1,250 cedis" is fine when a tool said "GHS 1,250.00". It
 * does no arithmetic: a sum, a difference or a percentage the model worked out itself is
 * unsupported even when it is right, because nothing here could tell when it is wrong.
 *
 * The one exception is denying a figure the owner asked about, see {@link isDenialOfAskedFigure}.
 *
 * What it does not do is understand the sentence. A real figure given the wrong meaning, or a
 * false claim without a figure ("nobody owes you"), passes; the evals measure those.
 */
export function checkAnswer(answer: string, evidence: Evidence): AnswerCheck {
  const text = blankQuotes(normalizeText(answer), evidence.quotes);
  const unsupported = extractFigures(text)
    .filter((figure) => !isSupported(figure, evidence))
    .filter((figure) => !(evidence.checkedBooks && isDenialOfAskedFigure(figure, text, evidence.asked)))
    .map((figure) => figure.text);
  return { grounded: unsupported.length === 0, unsupported: [...new Set(unsupported)] };
}

function isSupported(figure: Figure, evidence: Evidence): boolean {
  switch (figure.kind) {
    case "money":
      return figure.pesewas !== null && evidence.amounts.has(figure.pesewas);
    case "date":
      return [...evidence.days].some((day) => fallsOn(day, figure));
    case "time":
      return evidence.minutesOfDay.has(figure.minuteOfDay);
    case "number":
      return (
        evidence.numbers.has(figure.value) ||
        // "You made 330.00": an amount without its currency.
        (figure.looksLikeMoney && evidence.amounts.has(Math.round(figure.value * 100))) ||
        [...evidence.days].some((day) => Number(day.slice(0, 4)) === figure.value)
      );
    case "other":
      return false;
  }
}

/** Whether an ISO day fits the parts of the date that were written. */
function fallsOn(isoDay: string, { year, month, day }: Extract<Figure, { kind: "date" }>): boolean {
  const [y, m, d] = isoDay.split("-").map(Number);
  return m === month && (year === null || y === year) && (day === null || d === day);
}

/** Blanks names and references quoted word for word (in any case), so their digits are not read as figures. */
function blankQuotes(text: string, quotes: readonly string[]): string {
  if (quotes.length === 0) return text;
  // Longest first, so "INV-0001-B" is not left half-read by "INV-0001".
  const anyQuote = quotes.map((quote) => quote.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const pattern = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${anyQuote})(?![\p{L}\p{N}])`, "giu");
  return text.replace(pattern, (quoted) => CONSUMED.repeat(quoted.length));
}
