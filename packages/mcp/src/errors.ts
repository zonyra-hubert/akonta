/**
 * Failures from talking to Paystack. The stable `code` lets tools explain a failure to the model
 * without passing on Paystack's raw message text (or anything else from the response).
 */
export type PaystackErrorCode =
  /** Paystack refused the secret key (HTTP 401). */
  | "AUTHENTICATION_FAILED"
  /** The record asked for does not exist (HTTP 404). */
  | "NOT_FOUND"
  /** Paystack understood the request and rejected it (other 4xx). */
  | "REQUEST_REJECTED"
  /** Paystack is rate limiting this key (HTTP 429). Safe to retry later. */
  | "RATE_LIMITED"
  /** Paystack could not be reached, timed out or failed on its side (5xx). Safe to retry. */
  | "UNAVAILABLE"
  /** Paystack answered with something that does not match its documented shape. */
  | "INVALID_RESPONSE";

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

  /** True for failures where asking again later may succeed. */
  get retryable(): boolean {
    return this.code === "UNAVAILABLE" || this.code === "RATE_LIMITED";
  }
}

export function isPaystackError(error: unknown): error is PaystackError {
  return error instanceof PaystackError;
}
