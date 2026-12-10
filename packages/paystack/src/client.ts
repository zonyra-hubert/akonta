import { z } from "zod";
import { PaystackError } from "./errors.js";

export const PAYSTACK_BASE_URL = "https://api.paystack.co";
const DEFAULT_TIMEOUT_MS = 10_000;

/** Largest amount accepted: matches the Postgres INTEGER columns that store pesewas. */
export const MAX_TRANSACTION_PESEWAS = 2_147_483_647;

/**
 * Paystack references may contain letters, digits, `-`, `.` and `=` only.
 * We cap the length well inside Paystack's limit.
 */
export const REFERENCE_PATTERN = /^[A-Za-z0-9.=-]{6,100}$/;

export interface PaystackClientOptions {
  /** A Paystack secret key (`sk_test_…` or `sk_live_…`). Never sent anywhere but Paystack. */
  readonly secretKey: string;
  /** Overrides the API origin, e.g. for a local stub. Defaults to {@link PAYSTACK_BASE_URL}. */
  readonly baseUrl?: string;
  /** Abort any request that takes longer than this. Defaults to 10 seconds. */
  readonly timeoutMs?: number;
  /** Injected for tests; defaults to the global fetch. */
  readonly fetch?: typeof fetch;
}

export const initializeTransactionInputSchema = z.object({
  email: z.email(),
  /** Paystack takes amounts in the currency's subunit, which for GHS is pesewas. */
  amountPesewas: z.number().int().positive().max(MAX_TRANSACTION_PESEWAS),
  reference: z.string().regex(REFERENCE_PATTERN),
  currency: z.literal("GHS").default("GHS"),
  callbackUrl: z.url({ protocol: /^https?$/ }).optional(),
  /** Flat key/value pairs echoed back on the webhook, e.g. our payment and business ids. */
  metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
});

export type InitializeTransactionInput = z.input<typeof initializeTransactionInputSchema>;

export interface InitializedTransaction {
  /** Hosted checkout page to send the payer to. */
  readonly authorizationUrl: string;
  /** Token for Paystack's inline popup, as an alternative to the redirect. */
  readonly accessCode: string;
  readonly reference: string;
}

export interface PaystackBalance {
  readonly currency: string;
  /** Available balance in the currency's subunit (pesewas for GHS). */
  readonly balance: number;
}

export interface PaystackClient {
  /** Starts a transaction and returns the checkout URL for the payer. */
  initializeTransaction(input: InitializeTransactionInput): Promise<InitializedTransaction>;
  /**
   * Reads the integration's balances. Cheap and side-effect free, so it doubles as the
   * check that a secret key is genuine before we store it.
   */
  fetchBalances(): Promise<PaystackBalance[]>;
}

const initializeDataSchema = z.object({
  authorization_url: z.url(),
  access_code: z.string().min(1),
  reference: z.string().min(1),
});

const balanceDataSchema = z.array(
  z.object({ currency: z.string(), balance: z.number().int() }),
);

/** Every Paystack response is wrapped in `{ status, message, data }`. */
const errorEnvelopeSchema = z.object({ status: z.literal(false), message: z.string() });

/** Creates a client bound to one secret key. Cheap: create one per business per request. */
export function createPaystackClient(options: PaystackClientOptions): PaystackClient {
  const request = createRequester(options);

  return {
    async initializeTransaction(input) {
      const parsed = initializeTransactionInputSchema.safeParse(input);
      if (!parsed.success) {
        throw new PaystackError(
          "INVALID_REQUEST",
          `Invalid transaction: ${z.prettifyError(parsed.error)}`,
        );
      }
      const { email, amountPesewas, reference, currency, callbackUrl, metadata } = parsed.data;
      const data = await request("POST", "/transaction/initialize", initializeDataSchema, {
        email,
        amount: amountPesewas,
        reference,
        currency,
        ...(callbackUrl && { callback_url: callbackUrl }),
        ...(metadata && { metadata }),
      });
      return {
        authorizationUrl: data.authorization_url,
        accessCode: data.access_code,
        reference: data.reference,
      };
    },

    async fetchBalances() {
      return request("GET", "/balance", balanceDataSchema);
    },
  };
}

type Requester = <T>(
  method: "GET" | "POST",
  path: string,
  dataSchema: z.ZodType<T>,
  body?: unknown,
) => Promise<T>;

function createRequester({
  secretKey,
  baseUrl = PAYSTACK_BASE_URL,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetch: fetchImpl = globalThis.fetch,
}: PaystackClientOptions): Requester {
  const origin = baseUrl.replace(/\/+$/, "");

  return async (method, path, dataSchema, body) => {
    let response: Response;
    try {
      response = await fetchImpl(`${origin}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${secretKey}`,
          Accept: "application/json",
          ...(body !== undefined && { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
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

    const envelope = z.object({ status: z.literal(true), data: dataSchema }).safeParse(payload);
    if (!envelope.success) {
      throw new PaystackError(
        "INVALID_RESPONSE",
        `Unexpected response from Paystack ${method} ${path}`,
        response.status,
        { cause: envelope.error },
      );
    }
    return envelope.data.data;
  };
}

/** Parses a JSON body, returning undefined for empty or non-JSON bodies (e.g. a proxy's HTML). */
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
  if (status >= 500 || status === 429) return new PaystackError("UNAVAILABLE", message, status);
  return new PaystackError("REQUEST_REJECTED", message, status);
}
