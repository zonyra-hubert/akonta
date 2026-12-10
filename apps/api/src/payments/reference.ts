import { randomBytes } from "node:crypto";
import { REFERENCE_PATTERN } from "@akonta/paystack";

/** Every reference Akonta generates starts with this, so they stand out in the Paystack dashboard. */
export const REFERENCE_PREFIX = "akt";

/**
 * Generates a payment reference such as `akt-mj3k2c1x-9f2c4e7a1b3d5f60a8c2`.
 *
 * - The base-36 timestamp makes references roughly sortable by creation time.
 * - 80 random bits make a collision vanishingly unlikely; the database's unique
 *   (business_id, reference) index is the backstop.
 * - Only lower-case letters, digits and `-`, which Paystack accepts (it refuses `_`).
 */
export function generatePaymentReference(now: Date = new Date()): string {
  const reference = `${REFERENCE_PREFIX}-${now.getTime().toString(36)}-${randomBytes(10).toString("hex")}`;
  // Cheap insurance that a future format change cannot produce a reference Paystack rejects.
  if (!REFERENCE_PATTERN.test(reference)) throw new Error(`Generated an invalid reference: ${reference}`);
  return reference;
}
