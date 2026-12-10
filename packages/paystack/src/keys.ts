/**
 * Paystack API key formats.
 *
 * Paystack issues a pair of keys per mode: a secret key (`sk_test_…` / `sk_live_…`) that
 * authorises server-side calls, and a public key (`pk_test_…` / `pk_live_…`) that is safe
 * to ship to browsers. The prefix tells us the mode, so a live key can be refused before
 * it ever reaches Paystack.
 */

export type PaystackMode = "test" | "live";
export type PaystackKeyKind = "secret" | "public";

export interface ParsedPaystackKey {
  readonly kind: PaystackKeyKind;
  readonly mode: PaystackMode;
  /** The key exactly as given (trimmed). */
  readonly key: string;
}

/**
 * `sk_` or `pk_`, the mode, then the key body. Paystack bodies are 40 hex characters today;
 * we accept any 20+ alphanumerics so a future format change does not lock merchants out,
 * while still catching obvious paste mistakes (a URL, a truncated key, stray quotes).
 */
const KEY_PATTERN = /^(sk|pk)_(test|live)_([A-Za-z0-9]{20,})$/;

/** Parses a Paystack key, or returns null when it is not one. Whitespace around it is ignored. */
export function parsePaystackKey(raw: string): ParsedPaystackKey | null {
  const key = raw.trim();
  const match = KEY_PATTERN.exec(key);
  if (!match) return null;
  const [, prefix, mode] = match;
  return {
    kind: prefix === "sk" ? "secret" : "public",
    mode: mode as PaystackMode,
    key,
  };
}

/** True when `raw` is a test-mode secret key (`sk_test_…`). */
export function isTestSecretKey(raw: string): boolean {
  const parsed = parsePaystackKey(raw);
  return parsed?.kind === "secret" && parsed.mode === "test";
}

/**
 * The last four characters of a key, for showing which key is connected without
 * revealing it. Returns an empty string for anything too short to be a real key.
 */
export function keyLast4(key: string): string {
  const trimmed = key.trim();
  return trimmed.length >= 8 ? trimmed.slice(-4) : "";
}
