import { z } from "zod";
import { PaystackError } from "./errors.js";
import {
  listSettlementsInputSchema,
  pageMetaSchema,
  pageOptionsSchema,
  settlementSchema,
  settlementTransactionSchema,
  toSettlement,
  toSettlementTransaction,
  type ListSettlementsInput,
  type PageOptions,
  type PaystackPage,
  type PaystackSettlement,
  type PaystackSettlementTransaction,
} from "./settlements.js";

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
  /** One page of the payouts Paystack made (or is making) to the bank between two moments. */
  listSettlements(input: ListSettlementsInput): Promise<PaystackPage<PaystackSettlement>>;
  /** One page of the transactions paid out in a settlement. */
  listSettlementTransactions(
    settlementId: string,
    options?: PageOptions,
  ): Promise<PaystackPage<PaystackSettlementTransaction>>;
}

/** Settlement ids go into a URL path, so only plain id characters are allowed. */
const SETTLEMENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

const initializeDataSchema = z.object({
  authorization_url: z.url(),
  access_code: z.string().min(1),
  reference: z.string().min(1),
});

const balanceDataSchema = z.array(
  z.object({ currency: z.string(), balance: z.number().int() }),
);

/** Every Paystack response is wrapped in `{ status, message, data }`. */
const successEnvelopeSchema = z.looseObject({ status: z.literal(true) });

const errorEnvelopeSchema = z.object({ status: z.literal(false), message: z.string() });

/** Creates a client bound to one secret key. Cheap: create one per business per request. */
export function createPaystackClient(options: PaystackClientOptions): PaystackClient {
  const send = createRequester(options);
  /** For endpoints whose answer is just `data`. */
  const request = async <T>(method: "GET" | "POST", path: string, dataSchema: z.ZodType<T>, body?: unknown) =>
    (await send(method, path, z.object({ data: dataSchema }), body)).data;
  /** For list endpoints: `data` is an array and `meta` says which page it is. */
  const requestPage = async <Raw, T>(path: string, itemSchema: z.ZodType<Raw>, toItem: (raw: Raw) => T) => {
    const { data, meta } = await send("GET", path, z.object({ data: z.array(itemSchema), meta: pageMetaSchema }));
    return { items: data.map(toItem), page: meta.page, pageCount: meta.pageCount };
  };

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

    async listSettlements(input) {
      const parsed = listSettlementsInputSchema.safeParse(input);
      if (!parsed.success) {
        throw new PaystackError("INVALID_REQUEST", `Invalid settlement query: ${z.prettifyError(parsed.error)}`);
      }
      const { from, to, page, perPage } = parsed.data;
      const query = new URLSearchParams({
        from: from.toISOString(),
        to: to.toISOString(),
        page: String(page),
        perPage: String(perPage),
      });
      return requestPage(`/settlement?${query}`, settlementSchema, toSettlement);
    },

    async listSettlementTransactions(settlementId, options = {}) {
      const parsed = pageOptionsSchema.safeParse(options);
      if (!SETTLEMENT_ID_PATTERN.test(settlementId) || !parsed.success) {
        throw new PaystackError("INVALID_REQUEST", "Invalid settlement id or page options.");
      }
      const query = new URLSearchParams({ page: String(parsed.data.page), perPage: String(parsed.data.perPage) });
      return requestPage(
        `/settlement/${settlementId}/transactions?${query}`,
        settlementTransactionSchema,
        toSettlementTransaction,
      );
    },
  };
}

/**
 * Sends one request and checks the envelope. `envelopeSchema` describes everything but
 * `status` (usually `{ data }`, plus `meta` on lists).
 */
type Requester = <T>(
  method: "GET" | "POST",
  path: string,
  envelopeSchema: z.ZodType<T>,
  body?: unknown,
) => Promise<T>;

function createRequester({
  secretKey,
  baseUrl = PAYSTACK_BASE_URL,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetch: fetchImpl = globalThis.fetch,
}: PaystackClientOptions): Requester {
  const origin = baseUrl.replace(/\/+$/, "");

  return async (method, path, envelopeSchema, body) => {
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

    const succeeded = successEnvelopeSchema.safeParse(payload).success;
    const envelope = envelopeSchema.safeParse(payload);
    if (!succeeded || !envelope.success) {
      throw new PaystackError(
        "INVALID_RESPONSE",
        `Unexpected response from Paystack ${method} ${path}`,
        response.status,
        { cause: envelope.error ?? payload },
      );
    }
    return envelope.data;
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
