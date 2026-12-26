import { z } from "zod";
import { createRequester, type GetRequester } from "./http.js";
import {
  MAX_PAGE_SIZE,
  pageMetaSchema,
  transactionSchema,
  transactionTotalsSchema,
  type PaystackPage,
} from "./schemas.js";
import type { PaystackTransaction, PaystackTransactionTotals } from "./types.js";

export interface PaystackReadClientOptions {
  readonly secretKey: string;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  /** Injected for tests; defaults to the global fetch. */
  readonly fetch?: typeof fetch;
}

export interface PageRequest {
  readonly page: number;
  readonly perPage: number;
}

/** A half-open or closed window of time; either end may be left open. */
export interface DateRange {
  readonly from?: Date;
  readonly to?: Date;
}

export type TransactionStatus = "success" | "failed" | "abandoned";

export interface ListTransactionsRequest extends PageRequest, DateRange {
  readonly status?: TransactionStatus;
  /** Paystack's numeric customer id (not the email or code). */
  readonly customerId?: string;
  /** Only transactions of exactly this amount, in minor units. */
  readonly amountMinor?: number;
}

/**
 * Read-only access to one Paystack integration. Methods only ever issue GETs; there is no way
 * to charge, refund or change anything through this client.
 */
export interface PaystackReadClient {
  listTransactions(request: ListTransactionsRequest): Promise<PaystackPage<PaystackTransaction>>;
  /** @throws PaystackError NOT_FOUND when no transaction has this id. */
  fetchTransaction(id: string): Promise<PaystackTransaction>;
  /**
   * Looks a transaction up by its reference. Paystack calls this "verify"; it reads the current
   * status and changes nothing.
   *
   * @throws PaystackError NOT_FOUND when no transaction has this reference.
   */
  verifyTransaction(reference: string): Promise<PaystackTransaction>;
  transactionTotals(range: DateRange): Promise<PaystackTransactionTotals>;
}

/** Values that go into a URL path: plain id and reference characters only. */
const PATH_SEGMENT_PATTERN = /^[A-Za-z0-9._=-]{1,200}$/;

export function createPaystackReadClient(options: PaystackReadClientOptions): PaystackReadClient {
  const get = createRequester(options);

  return {
    listTransactions: (request) =>
      getPage(get, "/transaction", transactionSchema, toTransaction, {
        ...pageQuery(request),
        ...rangeQuery(request),
        status: request.status,
        customer: request.customerId,
        amount: request.amountMinor,
      }),

    async fetchTransaction(id) {
      const { data } = await get(`/transaction/${pathSegment(id)}`, {}, z.object({ data: transactionSchema }));
      return toTransaction(data);
    },

    async verifyTransaction(reference) {
      const { data } = await get(
        `/transaction/verify/${pathSegment(reference)}`,
        {},
        z.object({ data: transactionSchema }),
      );
      return toTransaction(data);
    },

    async transactionTotals(range) {
      const { data } = await get("/transaction/totals", rangeQuery(range), z.object({ data: transactionTotalsSchema }));
      return {
        transactionCount: data.total_transactions,
        volume: data.total_volume_by_currency.map(({ currency, amount }) => ({ currency, amountMinor: amount })),
        pendingPayout: data.pending_transfers_by_currency.map(({ currency, amount }) => ({
          currency,
          amountMinor: amount,
        })),
      };
    },
  };
}

/** Fetches one page of a list endpoint and maps each row. */
export async function getPage<Raw, T>(
  get: GetRequester,
  path: string,
  itemSchema: z.ZodType<Raw>,
  toItem: (raw: Raw) => T,
  query: Record<string, string | number | undefined>,
): Promise<PaystackPage<T>> {
  const { data, meta } = await get(path, query, z.object({ data: z.array(itemSchema), meta: pageMetaSchema }));
  return { items: data.map(toItem), page: meta.page, pageCount: meta.pageCount, total: meta.total ?? null };
}

export function pageQuery({ page, perPage }: PageRequest) {
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(perPage) || perPage < 1 || perPage > MAX_PAGE_SIZE) {
    throw new RangeError(`page must be at least 1 and perPage between 1 and ${MAX_PAGE_SIZE}`);
  }
  return { page, perPage };
}

export function rangeQuery({ from, to }: DateRange) {
  if (from && to && from.getTime() > to.getTime()) throw new RangeError("from must not be after to");
  return { from: from?.toISOString(), to: to?.toISOString() };
}

/** Refuses anything that could change the path (slashes, `..`, query characters). */
export function pathSegment(value: string): string {
  if (!PATH_SEGMENT_PATTERN.test(value) || value.includes("..")) {
    throw new RangeError("Invalid id or reference");
  }
  return value;
}

export function toTransaction(raw: z.output<typeof transactionSchema>): PaystackTransaction {
  const customer = raw.customer;
  const name = customer ? [customer.first_name, customer.last_name].filter(Boolean).join(" ") : "";
  return {
    id: raw.id,
    reference: raw.reference,
    status: raw.status,
    currency: raw.currency,
    amountMinor: raw.amount,
    feesMinor: raw.fees ?? null,
    channel: raw.channel,
    gatewayResponse: raw.gateway_response,
    paidAt: raw.paid_at ?? raw.paidAt ?? null,
    createdAt: raw.created_at ?? raw.createdAt ?? null,
    customer: customer
      ? { email: customer.email.toLowerCase(), code: customer.customer_code || null, name: name || null }
      : null,
  };
}
