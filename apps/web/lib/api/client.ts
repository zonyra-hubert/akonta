import { deriveServiceTokenKey, signServiceToken } from "@akonta/service-auth";
import { z } from "zod";

/**
 * Server-side client for the Akonta API. Only ever import this from server code (server
 * actions, route handlers, Server Components): it signs tokens with AUTH_SECRET.
 *
 * Each call mints a fresh one-minute service token for the signed-in user, so the browser
 * never holds an API credential and the API can trust who is asking.
 */

/** The API answered with an error, or could not be reached (status 0, code NETWORK_ERROR). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Per-field validation messages, when the API returned VALIDATION_FAILED. */
    readonly fieldErrors: Record<string, string[]> = {},
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const errorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.object({ fieldErrors: z.record(z.string(), z.array(z.string())) }).partial().optional(),
  }),
});

export const paystackConnectionSchema = z.object({
  mode: z.enum(["test", "live"]),
  secretKeyLast4: z.string(),
  publicKey: z.string().nullable(),
  connectedAt: z.coerce.date(),
  /** Paste into Paystack so it can confirm payments to Akonta. */
  webhookUrl: z.url(),
});

export type PaystackConnection = z.infer<typeof paystackConnectionSchema>;

export const initializedPaymentSchema = z.object({
  paymentId: z.string(),
  reference: z.string(),
  status: z.literal("pending"),
  amountPesewas: z.number().int(),
  currency: z.literal("GHS"),
  checkoutUrl: z.url(),
  accessCode: z.string(),
});

export type InitializedPayment = z.infer<typeof initializedPaymentSchema>;

export interface ApiClientOptions {
  /** API origin, e.g. http://localhost:4000. */
  readonly baseUrl: string;
  /** From deriveServiceTokenKey(AUTH_SECRET). */
  readonly tokenKey: Uint8Array;
  readonly timeoutMs?: number;
  /** Injected for tests. */
  readonly fetch?: typeof fetch;
}

/** Calls made on behalf of one user. */
export interface UserApi {
  getPaystackConnection(): Promise<PaystackConnection | null>;
  connectPaystack(input: { secretKey: string; publicKey?: string }): Promise<PaystackConnection>;
  disconnectPaystack(): Promise<void>;
  initializePayment(input: { amountPesewas: number; email: string }): Promise<InitializedPayment>;
}

export interface ApiClient {
  forUser(userId: string): UserApi;
}

export function createApiClient({
  baseUrl,
  tokenKey,
  timeoutMs = 15_000,
  fetch: fetchImpl = globalThis.fetch,
}: ApiClientOptions): ApiClient {
  const origin = baseUrl.replace(/\/+$/, "");

  async function send(userId: string, method: string, path: string, body?: unknown): Promise<unknown> {
    const token = await signServiceToken({ userId }, tokenKey);
    let response: Response;
    try {
      response = await fetchImpl(`${origin}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          ...(body !== undefined && { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new ApiError(0, "NETWORK_ERROR", "We could not reach the Akonta API. Try again shortly.");
    }

    if (response.status === 204) return undefined;
    const payload: unknown = await response.json().catch(() => undefined);
    if (!response.ok) throw toApiError(response.status, payload);
    return payload;
  }

  return {
    forUser(userId) {
      return {
        async getPaystackConnection() {
          const payload = await send(userId, "GET", "/v1/paystack/connection");
          return parse(z.object({ connection: paystackConnectionSchema.nullable() }), payload).connection;
        },
        async connectPaystack(input) {
          const payload = await send(userId, "PUT", "/v1/paystack/connection", input);
          return parse(z.object({ connection: paystackConnectionSchema }), payload).connection;
        },
        async disconnectPaystack() {
          await send(userId, "DELETE", "/v1/paystack/connection");
        },
        async initializePayment(input) {
          const payload = await send(userId, "POST", "/v1/payments/initialize", input);
          return parse(z.object({ payment: initializedPaymentSchema }), payload).payment;
        },
      };
    },
  };
}

function toApiError(status: number, payload: unknown): ApiError {
  const parsed = errorBodySchema.safeParse(payload);
  if (!parsed.success) return new ApiError(status, "UNEXPECTED_RESPONSE", `The API returned HTTP ${status}.`);
  const { code, message, details } = parsed.data.error;
  return new ApiError(status, code, message, details?.fieldErrors ?? {});
}

function parse<S extends z.ZodType>(schema: S, payload: unknown): z.output<S> {
  const result = schema.safeParse(payload);
  if (!result.success) throw new ApiError(502, "UNEXPECTED_RESPONSE", "The API returned an unexpected response.");
  return result.data;
}

let shared: ApiClient | undefined;

/**
 * The app-wide client, configured from API_URL (falling back to NEXT_PUBLIC_API_URL) and
 * AUTH_SECRET. Created on first use so `next build` does not need the secrets.
 */
export function getApiClient(): ApiClient {
  shared ??= createApiClient({
    baseUrl: process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000",
    tokenKey: deriveServiceTokenKey(process.env.AUTH_SECRET),
  });
  return shared;
}
