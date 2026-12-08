/**
 * Money helpers. All amounts in Akonta are integer pesewas (1 GHS = 100 pesewas);
 * floats never touch the ledger.
 */

/** Pesewas in one cedi. */
export const PESEWAS_PER_CEDI = 100;

/**
 * Largest amount a single journal line can hold. Amounts are stored in a Postgres
 * INTEGER column, so anything above 2^31 - 1 (GHS 21,474,836.47) would overflow.
 */
export const MAX_LINE_PESEWAS = 2_147_483_647;

/** True when `value` is a whole, strictly positive pesewa amount that fits in a line. */
export function isValidLineAmount(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0 && value <= MAX_LINE_PESEWAS;
}

/**
 * Adds pesewa amounts exactly.
 *
 * @throws RangeError if any amount is not an integer or the total leaves the range in
 *   which JavaScript numbers are exact (Number.MAX_SAFE_INTEGER).
 */
export function sumPesewas(amounts: Iterable<number>): number {
  let total = 0;
  for (const amount of amounts) {
    if (!Number.isSafeInteger(amount)) {
      throw new RangeError(`Expected an integer pesewa amount, got ${amount}`);
    }
    total += amount;
    if (!Number.isSafeInteger(total)) {
      throw new RangeError("Pesewa total exceeds the safe integer range");
    }
  }
  return total;
}

/**
 * Formats pesewas as a cedi string for logs and messages, e.g. 123456 -> "GHS 1,234.56".
 * Uses integer arithmetic so there is no floating-point rounding.
 */
export function formatGhs(pesewas: number): string {
  if (!Number.isSafeInteger(pesewas)) {
    throw new RangeError(`Expected an integer pesewa amount, got ${pesewas}`);
  }
  const sign = pesewas < 0 ? "-" : "";
  const abs = Math.abs(pesewas);
  const cedis = Math.trunc(abs / PESEWAS_PER_CEDI);
  const rest = abs % PESEWAS_PER_CEDI;
  const grouped = cedis.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}GHS ${grouped}.${rest.toString().padStart(2, "0")}`;
}
