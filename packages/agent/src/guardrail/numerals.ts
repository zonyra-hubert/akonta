/** Shared building blocks for reading numbers written in digits. */

/** "1250", "1,250", "1,250.00". Thousands separators must be in the right places. */
export const NUMERAL = String.raw`(?:\d{1,3}(?:,\d{3})+(?!\d)(?:\.\d+)?|\d+(?:\.\d+)?)`;

/** "k", "thousand", "million"... after a numeral. */
export const SCALE = String.raw`\s?(?:k|hundred|thousand|m|mil|million|bn|billion)\b`;

/** Not straight after a letter or digit: the start of a word. */
export const WORD_START = String.raw`(?<![\p{L}\p{N}])`;

const SCALE_VALUES: Readonly<Record<string, number>> = {
  k: 1e3, hundred: 1e2, thousand: 1e3, m: 1e6, mil: 1e6, million: 1e6, bn: 1e9, billion: 1e9,
};

/** The value of a {@link NUMERAL}, times its {@link SCALE} if it has one. */
export function numeralValue(numeral: string, scale?: string): number {
  const value = Number(numeral.replaceAll(",", ""));
  return scale === undefined ? value : value * (SCALE_VALUES[scale.trim().toLowerCase()] ?? Number.NaN);
}
