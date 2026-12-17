/** Every invoice number starts with this. */
export const INVOICE_NUMBER_PREFIX = "INV";

const MIN_DIGITS = 4;

/**
 * Formats a business's n-th invoice as `INV-0001`. Padding keeps the first 9,999 the same width;
 * later ones simply grow (`INV-10000`).
 */
export function formatInvoiceNumber(sequence: number): string {
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new RangeError(`Expected a positive invoice sequence, got ${sequence}`);
  }
  return `${INVOICE_NUMBER_PREFIX}-${String(sequence).padStart(MIN_DIGITS, "0")}`;
}
