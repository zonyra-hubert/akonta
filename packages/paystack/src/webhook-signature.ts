import { createHmac, timingSafeEqual } from "node:crypto";

/** The header Paystack signs every webhook delivery with. */
export const PAYSTACK_SIGNATURE_HEADER = "x-paystack-signature";

/** A SHA-512 digest is 64 bytes, so a well-formed signature is 128 hex characters. */
const SIGNATURE_PATTERN = /^[0-9a-f]{128}$/i;

/**
 * Paystack's signature for a webhook body: the hex HMAC-SHA512 of the exact bytes it sent,
 * keyed with the merchant's secret key.
 *
 * The digest is over the raw bytes, never a re-serialised object: `JSON.stringify` does not
 * promise the same spacing, key order or number formatting Paystack used, so verifying a
 * parsed-then-stringified body would reject genuine events.
 */
export function computeWebhookSignature(rawBody: Uint8Array | string, secretKey: string): string {
  return createHmac("sha512", secretKey).update(rawBody).digest("hex");
}

/**
 * Whether `signature` (the `x-paystack-signature` header) proves `rawBody` came from Paystack
 * for the integration that owns `secretKey`.
 *
 * Malformed or missing signatures are rejected before any comparison, and the comparison
 * itself is constant-time, so response timing reveals nothing about how close a forged
 * signature came to the real one.
 */
export function verifyWebhookSignature(
  rawBody: Uint8Array | string,
  signature: string | undefined,
  secretKey: string,
): boolean {
  if (!signature || !SIGNATURE_PATTERN.test(signature)) return false;
  const expected = Buffer.from(computeWebhookSignature(rawBody, secretKey), "hex");
  const received = Buffer.from(signature, "hex");
  return expected.length === received.length && timingSafeEqual(expected, received);
}
