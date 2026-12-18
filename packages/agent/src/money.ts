import { MAX_LINE_PESEWAS, PESEWAS_PER_CEDI, formatGhs } from "@akonta/ledger";
import { z } from "zod";

/**
 * Money at the agent's boundary. Owners and the model think in cedis ("GHS 150"), the books in
 * integer pesewas, so amounts are converted exactly on the way in and reported both ways on the
 * way out.
 */

/** Tolerance for the float error in `cedis * 100` (19.99 * 100 = 1998.9999999999998). */
const FLOAT_SLACK = 1e-6;

/**
 * Converts a cedi amount with at most two decimal places to pesewas, exactly.
 *
 * @throws RangeError for amounts that are not finite or have fractions of a pesewa.
 */
export function cedisToPesewas(cedis: number): number {
  if (!Number.isFinite(cedis)) {
    throw new RangeError(`Expected a cedi amount, got ${cedis}`);
  }
  const scaled = cedis * PESEWAS_PER_CEDI;
  const pesewas = Math.round(scaled);
  if (Math.abs(scaled - pesewas) > FLOAT_SLACK) {
    throw new RangeError(`${cedis} has fractions of a pesewa; use at most two decimal places`);
  }
  // Math.round(-0.001) is -0, which is not a real amount.
  return pesewas === 0 ? 0 : pesewas;
}

/** A positive cedi amount from the model, as pesewas once parsed. */
export const cediAmountSchema = z
  .number()
  .positive()
  .max(MAX_LINE_PESEWAS / PESEWAS_PER_CEDI)
  .refine((cedis) => hasWholePesewas(cedis), "must have at most two decimal places")
  .transform(cedisToPesewas);

function hasWholePesewas(cedis: number): boolean {
  try {
    cedisToPesewas(cedis);
    return true;
  } catch {
    return false;
  }
}

/**
 * An amount in a tool result. `formatted` is what the model should quote, so it never has to
 * divide by 100 itself; `pesewas` is the exact figure for anything that adds amounts up.
 */
export interface Money {
  readonly pesewas: number;
  /** e.g. "GHS 1,234.56". */
  readonly formatted: string;
}

export function money(pesewas: number): Money {
  return { pesewas, formatted: formatGhs(pesewas) };
}

/**
 * Checks a tool result's amount is a whole number of pesewas and its text says the same thing,
 * so a bug can never show the model one figure and store another.
 */
export const moneySchema = z
  .object({
    pesewas: z.number().int(),
    formatted: z.string(),
  })
  // formatGhs throws on a non-integer, which the int() check above already reports.
  .refine((amount) => !Number.isSafeInteger(amount.pesewas) || amount.formatted === formatGhs(amount.pesewas), {
    message: "formatted does not match pesewas",
    path: ["formatted"],
  });
