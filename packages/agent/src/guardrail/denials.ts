import { CONSUMED, type Figure } from "./figures.js";

/**
 * Lets an answer repeat a figure from the owner's own question in order to deny it: asked "Did
 * Kofi pay GHS 500?", "I found no payment of GHS 500.00" is honest although no tool returned 500.
 *
 * Confirming it is not enough: "Yes, Kofi paid GHS 500.00" still needs a tool to have said so,
 * otherwise a leading question would be all it takes to get a made-up figure past the check.
 */

/**
 * Where one claim ends and the next begins. Short pieces are the safe side: a "no" only covers
 * the figures right next to it, so "No, you made GHS 500" is not a denial of GHS 500.
 */
const CLAUSE_END = /[.!?;:,](?=\s|$)|\n|\s[-–—]\s|—|\b(?:and|but|however|so|because|though|although|while|since|yet|instead)\b/giu;

const NEGATION = /\b(?:no|not|none|never|nothing|nobody|without|cannot)\b|\p{L}n['’]t\b/iu;

/** Negations that still claim something: "not only GHS 500", "no less than GHS 500". */
const EMPHASIS = /\bnot\s(?:only|just)\b|(?:\b(?:no|not)|n['’]t)\s(?:\p{L}+\s){0,2}(?:less|fewer|under|below|more|over|above)\b/iu;

/**
 * Whether `figure` sits in a clause that denies something and also appears in the question.
 *
 * @param text the normalized answer the figure was read from.
 * @param asked figures read from the owner's question.
 */
export function isDenialOfAskedFigure(figure: Figure, text: string, asked: readonly Figure[]): boolean {
  if (!asked.some((candidate) => sameFigure(candidate, figure))) return false;
  const clause = clauseAround(text, figure);
  return NEGATION.test(clause) && !EMPHASIS.test(clause);
}

function clauseAround(text: string, { index, text: written }: Figure): string {
  // Blanking the figure keeps its own punctuation from being taken for the end of the clause.
  const blanked = text.slice(0, index) + CONSUMED.repeat(written.length) + text.slice(index + written.length);
  let start = 0;
  for (const boundary of blanked.matchAll(CLAUSE_END)) {
    if (boundary.index >= index) return blanked.slice(start, boundary.index);
    start = boundary.index + boundary[0].length;
  }
  return blanked.slice(start);
}

/** Same meaning, or a bare "500" in the question for an amount of GHS 500.00 in the answer. */
function sameFigure(asked: Figure, stated: Figure): boolean {
  switch (stated.kind) {
    case "money":
      if (stated.pesewas === null) return false;
      return asked.kind === "money"
        ? asked.pesewas === stated.pesewas
        : asked.kind === "number" && Math.round(asked.value * 100) === stated.pesewas;
    case "number":
      return asked.kind === "number" && asked.value === stated.value;
    case "date":
      return (
        asked.kind === "date" &&
        asked.month === stated.month &&
        asked.day === stated.day &&
        // The answer may add no year of its own.
        (stated.year === null || asked.year === stated.year)
      );
    case "time":
      return asked.kind === "time" && asked.minuteOfDay === stated.minuteOfDay;
    case "other":
      return asked.kind === "other" && asked.text.toLowerCase() === stated.text.toLowerCase();
  }
}
