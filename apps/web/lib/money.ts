import { z } from "zod";

/** The smallest amount a customer can be asked to pay (GHS 0.10). The API enforces it too. */
export const MIN_PAYMENT_PESEWAS = 10;

/**
 * Turns a cedi amount typed by a person ("25", "25.5", "1,250.00") into integer pesewas
 * using string arithmetic, so no floating-point value ever stands in for money.
 * Returns null for anything that is not a plain non-negative amount with at most two
 * decimal places.
 */
export function parseCedisToPesewas(input: string): number | null {
  const cleaned = input.trim().replace(/^GH(S|₵)\s*/i, "").replace(/,/g, "");
  const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) return null;
  const [, cedis, fraction = ""] = match;
  return Number(cedis) * 100 + Number(fraction.padEnd(2, "0"));
}

/**
 * A required form field holding an amount in cedis, parsed to pesewas. `smallest` names what is
 * too small, e.g. "The smallest invoice is GHS 0.10."
 */
export function cedisAmountField(smallest: string) {
  return z
    .string({ error: "Enter an amount in cedis." })
    .transform((value, ctx) => {
      const pesewas = parseCedisToPesewas(value);
      if (pesewas === null) {
        ctx.addIssue({ code: "custom", message: "Enter an amount like 25 or 25.50." });
        return z.NEVER;
      }
      return pesewas;
    })
    .pipe(z.number().min(MIN_PAYMENT_PESEWAS, smallest));
}
