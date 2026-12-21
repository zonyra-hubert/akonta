import type { FigureMatcher } from "./figures.js";
import { NUMERAL, SCALE, WORD_START, numeralValue } from "./numerals.js";

/**
 * Everything numeric that is not cedis or a date: plain numbers, and the forms no tool ever
 * returns (percentages, other currencies, references), which the check can only let through when
 * they are quoted from the books word for word.
 */

/** "$50", "USD 50", "50 dollars": the books are in cedis only. */
const foreignCurrency: FigureMatcher = {
  pattern: new RegExp(
    String.raw`(?:\p{Sc}|${WORD_START}(?:USD|EUR|GBP|NGN|XOF|CFA))\s?${NUMERAL}(?:${SCALE})?|${WORD_START}${NUMERAL}(?:${SCALE})?\s?(?:\p{Sc}|(?:USD|EUR|GBP|NGN|XOF|CFA|dollars?|euros?|pounds?|naira)\b)`,
    "giu",
  ),
  read: () => [{ kind: "other", what: "currency" }],
};

const percentage: FigureMatcher = {
  pattern: new RegExp(String.raw`${WORD_START}${NUMERAL}\s?(?:%|percent\b|per\scent\b|percentage\spoints?\b)`, "giu"),
  read: () => [{ kind: "other", what: "percentage" }],
};

/**
 * A code mixing letters and digits: "INV-0001", "AKN-1A2B", "ama24". A digit-then-word compound
 * such as "7-day" is left for the plain-number reader.
 */
const reference: FigureMatcher = {
  pattern: new RegExp(
    String.raw`${WORD_START}(?!\d+(?:-\p{L}+)+(?![\p{L}\p{N}_-]))(?=[\p{N}_-]*\p{L})(?=[\p{L}_-]*\p{N})[\p{L}\p{N}]+(?:[-_]+[\p{L}\p{N}]+)*`,
    "gu",
  ),
  read: () => [{ kind: "other", what: "reference" }],
};

const plainNumber: FigureMatcher = {
  pattern: new RegExp(`(?:${WORD_START}(?<minus>[-−]))?(?<amount>${NUMERAL})(?<scale>${SCALE})?`, "giu"),
  read: ({ groups }) => {
    const value = numeralValue(groups!.amount!, groups!.scale);
    return [
      {
        kind: "number",
        value: groups!.minus && value !== 0 ? -value : value,
        // "330.00" is how money is written, so it may be an amount missing its currency.
        looksLikeMoney: /\.\d{2}$/.test(groups!.amount!) && groups!.scale === undefined,
      },
    ];
  },
};

/** Digits of other scripts. The model has no reason to use them, so nothing vouches for them. */
const unreadableNumeral: FigureMatcher = {
  pattern: /\p{N}+/gu,
  read: () => [{ kind: "other", what: "numeral" }],
};

export const numberMatchers: readonly FigureMatcher[] = [
  foreignCurrency,
  percentage,
  reference,
  plainNumber,
  unreadableNumeral,
];
