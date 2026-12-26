import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { isPaystackError, type PaystackErrorCode } from "./errors.js";

/**
 * A successful tool result: the data as `structuredContent` for clients that read it, and the
 * same data as JSON text for clients (and models) that only see `content`.
 */
export function jsonResult(data: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    structuredContent: data,
  };
}

/** What the model is told for each Paystack failure. Written for a person, never Paystack's raw text. */
const PAYSTACK_MESSAGES: Record<PaystackErrorCode, string> = {
  AUTHENTICATION_FAILED:
    "Paystack rejected the secret key. Check PAYSTACK_SECRET_KEY in the MCP server's configuration.",
  NOT_FOUND: "Paystack has no record matching that. Check the id, reference, email or code and try again.",
  REQUEST_REJECTED: "Paystack rejected the request. Check the filters (dates, status, amount) and try again.",
  RATE_LIMITED: "Paystack is rate limiting requests right now. Wait a minute before asking again.",
  UNAVAILABLE: "Paystack could not be reached or did not answer in time. Try again shortly.",
  INVALID_RESPONSE: "Paystack sent a response this server could not read, so nothing is reported.",
};

/**
 * Turns any failure inside a tool into an error result the model can act on. Only known,
 * safe messages are passed through; anything unexpected gets a generic message so stack traces,
 * URLs and keys never reach the model.
 */
export function errorResult(error: unknown): CallToolResult {
  return { content: [{ type: "text", text: describeError(error) }], isError: true };
}

function describeError(error: unknown): string {
  if (isPaystackError(error)) return PAYSTACK_MESSAGES[error.code];
  // Our own input checks (paging, periods, ids) throw RangeError with messages written for users.
  if (error instanceof RangeError) return error.message;
  return "Something went wrong while reading from Paystack, so nothing is reported.";
}
