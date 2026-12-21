import { cedisToPesewas } from "../money.js";
import type { FigureMatcher, FigureValue } from "./figures.js";
import { NUMERAL, SCALE, WORD_START, numeralValue } from "./numerals.js";

/**
 * Cedi amounts however the model writes them: "GHS 1,250.00", "GH₵1.2k", "-GHS 25.50",
 * "1,250 cedis", "3 cedis and 50 pesewas". A minus sign must touch the amount, so the dash in
 * "Ama - GHS 50.00" is punctuation.
 */

const MINUS = "[-−–]";
const SYMBOL = "(?:GHS|GH₵|GH¢|GHC|₵|¢)";
const UNIT = String.raw`(?:Ghana(?:ian)?\s)?(?:cedis?|GHS|GHC|GH₵|GH¢)(?![\p{L}\p{N}])`;

const symbolFirst: FigureMatcher = {
  pattern: new RegExp(
    `${WORD_START}(?<minus>${MINUS})?(?<!\\p{L})${SYMBOL}\\s?(?<innerMinus>${MINUS})?(?<amount>${NUMERAL})(?<scale>${SCALE})?`,
    "giu",
  ),
  read: ({ groups }) => [
    cedis(numeralValue(groups!.amount!, groups!.scale), Boolean(groups!.minus ?? groups!.innerMinus)),
  ],
};

const unitLast: FigureMatcher = {
  pattern: new RegExp(
    `${WORD_START}(?<minus>${MINUS})?(?<amount>${NUMERAL})(?<scale>${SCALE})?\\s?${UNIT}(?:,?\\s(?:and\\s)?(?<pesewas>\\d{1,2})\\spesewas?\\b)?`,
    "giu",
  ),
  read: ({ groups }) => [
    cedis(numeralValue(groups!.amount!, groups!.scale) + Number(groups!.pesewas ?? 0) / 100, Boolean(groups!.minus)),
  ],
};

const pesewasOnly: FigureMatcher = {
  pattern: new RegExp(`${WORD_START}(?<minus>${MINUS})?(?<amount>${NUMERAL})(?<scale>${SCALE})?\\s?pesewas?\\b`, "giu"),
  read: ({ groups }) => {
    const pesewas = numeralValue(groups!.amount!, groups!.scale);
    return [{ kind: "money", pesewas: Number.isSafeInteger(pesewas) ? signed(pesewas, Boolean(groups!.minus)) : null }];
  },
};

export const moneyMatchers: readonly FigureMatcher[] = [symbolFirst, unitLast, pesewasOnly];

/** A cedi amount as a figure; null pesewas when it is finer than a pesewa or absurdly large. */
export function cedis(amount: number, negative = false): FigureValue {
  try {
    return { kind: "money", pesewas: signed(cedisToPesewas(amount), negative) };
  } catch {
    return { kind: "money", pesewas: null };
  }
}

function signed(pesewas: number, negative: boolean): number {
  // Avoids -0, which is not equal to 0 in every comparison.
  return negative && pesewas !== 0 ? -pesewas : pesewas;
}
