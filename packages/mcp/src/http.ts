import { z } from "zod";
import { PaystackError } from "./errors.js";

export interface RequesterOptions {
  readonly secretKey: string;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  /** Injected for tests; defaults to the global fetch. */
  readonly fetch?: typeof fetch;
}

/** Query string values; `undefined` entries are left out. */
export type Query = Readonly<Record<string, string | number | undefined>>;

/**
 * Sends a GET to Paystack and validates the reply against `envelopeSchema` (everything but
 * `status`, usually `{ data }`, plus `meta` on lists).
 *
 * There is deliberately no way to send any other method: this server is read-only by
 * construction, not just by convention in the tools.
 */
export type GetRequester = <T>(path: string, query: Query, envelopeSchema: z.ZodType<T>) => Promise<T>;

/** Every Paystack response is wrapped in `{ status, message, data }`. */
const successEnvelopeSchema = z.looseObject({ status: z.literal(true) });
const errorEnvelopeSchema = z.looseObject({ status: z.literal(false), message: z.string() });

export function createRequester({
  secretKey,
  baseUrl,
  timeoutMs,
  fetch: fetchImpl = globalThis.fetch,
}: RequesterOptions): GetRequester {
  const origin = baseUrl.replace(/\/+$/, "");

  return async (path, query, envelopeSchema) => {
    const url = `${origin}${path}${toQueryString(query)}`;
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: "GET",
        headers: { Authorization: `Bearer ${secretKey}`, Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      throw new PaystackError(
        "UNAVAILABLE",
        timedOut ? `Paystack did not answer within ${timeoutMs} ms` : "Could not reach Paystack",
        undefined,
        { cause: error },
      );
    }

    const payload = await readJson(response);
    if (!response.ok) throw errorFromResponse(response.status, payload);

    const envelope = envelopeSchema.safeParse(payload);
    if (!successEnvelopeSchema.safeParse(payload).success || !envelope.success) {
      throw new PaystackError("INVALID_RESPONSE", `Unexpected response from Paystack GET ${path}`, response.status, {
        cause: envelope.error ?? payload,
      });
    }
    return envelope.data;
  };
}

function toQueryString(query: Query): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** Parses a JSON body, returning undefined for empty or non-JSON bodies (e.g. a proxy's HTML page). */
async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function errorFromResponse(status: number, payload: unknown): PaystackError {
  const parsed = errorEnvelopeSchema.safeParse(payload);
  const message = parsed.success ? parsed.data.message : `Paystack returned HTTP ${status}`;
  if (status === 401) return new PaystackError("AUTHENTICATION_FAILED", message, status);
  if (status === 404) return new PaystackError("NOT_FOUND", message, status);
  if (status === 429) return new PaystackError("RATE_LIMITED", message, status);
  if (status >= 500) return new PaystackError("UNAVAILABLE", message, status);
  return new PaystackError("REQUEST_REJECTED", message, status);
}
