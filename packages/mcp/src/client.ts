import { z } from "zod";
import { createRequester, type GetRequester } from "./http.js";
import {
  MAX_PAGE_SIZE,
  balanceSchema,
  customerSchema,
  pageMetaSchema,
  settlementSchema,
  transactionSchema,
  transactionTotalsSchema,
  type PaystackPage,
} from "./schemas.js";
import type {
  PaystackBalance,
  PaystackCustomer,
  PaystackSettlement,
  PaystackTransaction,
  PaystackTransactionTotals,
} from "./types.js";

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
  /** Customers created in the range, newest first. */
  listCustomers(request: PageRequest & DateRange): Promise<PaystackPage<PaystackCustomer>>;
  /**
   * @param emailOrCode a customer's email address or Paystack code (CUS_…).
   * @throws PaystackError NOT_FOUND when there is no such customer.
   */
  fetchCustomer(emailOrCode: string): Promise<PaystackCustomer>;
  /** What Paystack holds for the integration, per currency. */
  fetchBalances(): Promise<PaystackBalance[]>;
  /** Payouts to the bank in the range. */
  listSettlements(request: PageRequest & DateRange): Promise<PaystackPage<PaystackSettlement>>;
}

/** Values that go into a URL path: plain id and reference characters only. */
const PATH_SEGMENT_PATTERN = /^[A-Za-z0-9._=-]{1,200}$/;
const CUSTOMER_CODE_PATTERN = /^CUS_[A-Za-z0-9]{1,100}$/;
const customerEmailSchema = z.email().max(320);

export function createPaystackReadClient(options: PaystackReadClientOptions): PaystackReadClient {
  const get = createRequester(options);

  return {
    listTransactions: async (request) =>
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

    listCustomers: async (request) =>
      getPage(get, "/customer", customerSchema, toCustomer, { ...pageQuery(request), ...rangeQuery(request) }),

    async fetchCustomer(emailOrCode) {
      const { data } = await get(
        `/customer/${customerKey(emailOrCode)}`,
        {},
        z.object({ data: customerSchema }),
      );
      return toCustomer(data);
    },

    async fetchBalances() {
      const { data } = await get("/balance", {}, z.object({ data: z.array(balanceSchema) }));
      return data.map(({ currency, balance }) => ({ currency, balanceMinor: balance }));
    },

    listSettlements: async (request) =>
      getPage(get, "/settlement", settlementSchema, toSettlement, { ...pageQuery(request), ...rangeQuery(request) }),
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

/** A customer's code as is, or their email lower-cased and URL-encoded (it may contain `+`). */
export function customerKey(emailOrCode: string): string {
  const value = emailOrCode.trim();
  if (CUSTOMER_CODE_PATTERN.test(value)) return value;
  if (customerEmailSchema.safeParse(value).success) return encodeURIComponent(value.toLowerCase());
  throw new RangeError("Expected a customer email address or code (CUS_…)");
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

function toCustomer(raw: z.output<typeof customerSchema>): PaystackCustomer {
  const name = [raw.first_name, raw.last_name].filter(Boolean).join(" ");
  return {
    id: raw.id,
    email: raw.email.toLowerCase(),
    code: raw.customer_code,
    name: name || null,
    phone: raw.phone,
    createdAt: raw.createdAt ?? raw.created_at ?? null,
  };
}

function toSettlement(raw: z.output<typeof settlementSchema>): PaystackSettlement {
  return {
    id: raw.id,
    status: raw.status,
    currency: raw.currency,
    netMinor: raw.total_amount,
    feesMinor: raw.total_fees ?? null,
    grossMinor: raw.total_processed ?? null,
    settledAt: raw.settlement_date ?? raw.createdAt ?? null,
  };
}
