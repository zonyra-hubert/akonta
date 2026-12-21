/**
 * Rewrites numbers spelled out in English as digits, so "three invoices" is checked against the
 * books just like "3 invoices".
 */

const WORD_VALUES: Readonly<Record<string, number>> = {
  a: 1, zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

const LARGE_SCALES: Readonly<Record<string, number>> = { thousand: 1e3, million: 1e6, billion: 1e9 };

const ONES = "one|two|three|four|five|six|seven|eight|nine";
const TEENS = "zero|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen";
const TENS = "twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety";
const JOIN = String.raw`,?\s+(?:and\s+)?`;

const BELOW_100 = String.raw`(?:(?:${TENS})(?:[\s-]+(?:${ONES})\b)?|${TEENS}|${ONES})`;
/** "two hundred and fifty", "a hundred", "forty-two". */
const GROUP = String.raw`(?:(?:${BELOW_100}|a)\s+hundred(?:${JOIN}${BELOW_100}\b)?|${BELOW_100})`;
const SCALED = String.raw`(?:${GROUP}|a)\s+(?:${Object.keys(LARGE_SCALES).join("|")})`;
const SPELLED_NUMBER = new RegExp(String.raw`\b(?:${SCALED}(?:${JOIN}${SCALED})*(?:${JOIN}${GROUP})?|${GROUP})\b`, "gi");

/**
 * "one" is usually not a count ("that one", "one of them"), so alone it only counts in front of
 * something the books hold: "one unpaid invoice".
 */
const COUNTED_NOUN = /^\s+(?!of\b)(?:\p{L}+\s+){0,2}?(?:invoice|payment|customer|sale|refund|cedi|pesewa|day|week|month)s?\b/iu;

/** Replaces every spelled-out number in `text` with digits: "two hundred cedis" → "200 cedis". */
export function spellOutToDigits(text: string): string {
  return text.replace(SPELLED_NUMBER, (words: string, offset: number) => {
    if (words.toLowerCase() === "one" && !COUNTED_NOUN.test(text.slice(offset + words.length))) return words;
    return String(valueOf(words));
  });
}

function valueOf(words: string): number {
  let total = 0;
  let group = 0;
  for (const word of words.toLowerCase().split(/[\s,-]+/)) {
    const scale = LARGE_SCALES[word];
    if (scale !== undefined) {
      total += group * scale;
      group = 0;
    } else if (word === "hundred") {
      group *= 100;
    } else {
      // "and" only joins the parts.
      group += WORD_VALUES[word] ?? 0;
    }
  }
  return total + group;
}
