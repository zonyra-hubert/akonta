/**
 * Presentation helpers shared by the tools. Paystack amounts are whole numbers in the currency's
 * subunit (100 per unit for every currency it settles: GHS, NGN, KES, ZAR, USD), so formatting
 * is integer arithmetic, never `amount / 100` on a float.
 */

const MINOR_PER_MAJOR = 100;
const thousands = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** An amount as tools report it: exact minor units for sums, plus text the model can quote. */
export interface Money {
  /** Whole minor units (pesewas for GHS). */
  readonly minor: number;
  readonly currency: string;
  /** e.g. "GHS 1,234.56". */
  readonly formatted: string;
}

/**
 * Formats whole minor units as "GHS 1,234.56".
 *
 * @throws RangeError for amounts that are not safe integers.
 */
export function formatMoney(minor: number, currency: string): string {
  if (!Number.isSafeInteger(minor)) throw new RangeError(`Expected whole minor units, got ${minor}`);
  const sign = minor < 0 ? "-" : "";
  const absolute = Math.abs(minor);
  const major = Math.floor(absolute / MINOR_PER_MAJOR);
  const cents = String(absolute % MINOR_PER_MAJOR).padStart(2, "0");
  return `${sign}${currency} ${thousands.format(major)}.${cents}`;
}

export function money(minor: number, currency: string): Money {
  return { minor, currency, formatted: formatMoney(minor, currency) };
}

/** Like {@link money}, for amounts Paystack may leave out. */
export function optionalMoney(minor: number | null, currency: string): Money | null {
  return minor === null ? null : money(minor, currency);
}

/** Dates go out as ISO-8601 strings in UTC, which every client parses the same way. */
export function isoDate(date: Date | null): string | null {
  return date ? date.toISOString() : null;
}
