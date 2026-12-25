/**
 * Errors raised by the Paystack client. Each carries a stable `code` so callers can map
 * failures to HTTP responses (or retries) without parsing Paystack's message text.
 */

export type PaystackErrorCode =
  /** Paystack refused the secret key (HTTP 401). */
  | "AUTHENTICATION_FAILED"
  /** Paystack understood the request and rejected it (other 4xx), e.g. a duplicate reference. */
  | "REQUEST_REJECTED"
  /** Paystack could not be reached, timed out or failed on its side (5xx). Safe to retry. */
  | "UNAVAILABLE"
  /** Paystack answered with something that does not match its documented shape. */
  | "INVALID_RESPONSE"
  /** The caller passed input that would never be accepted, so no request was sent. */
  | "INVALID_REQUEST"
  /** A list was longer than the caller allowed it to walk, so it was not read in full. */
  | "TOO_MANY_PAGES";

export class PaystackError extends Error {
  constructor(
    readonly code: PaystackErrorCode,
    message: string,
    /** HTTP status from Paystack, when a response was received. */
    readonly status?: number,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "PaystackError";
  }

  /** True for failures where sending the same request again may succeed. */
  get retryable(): boolean {
    return this.code === "UNAVAILABLE";
  }
}

/** Narrows an unknown thrown value to a {@link PaystackError}. */
export function isPaystackError(error: unknown): error is PaystackError {
  return error instanceof PaystackError;
}
