/** Raw Paystack payloads shaped like the documented responses, for tests. */

export const rawTransaction = {
  id: 4_099_260_516,
  domain: "test",
  status: "success",
  reference: "akt-mj3k2c1x-9f2c4e7a",
  amount: 25_000,
  fees: 488,
  currency: "GHS",
  channel: "mobile_money",
  gateway_response: "Approved",
  paid_at: "2026-12-11T10:15:22.000Z",
  created_at: "2026-12-11T10:14:01.000Z",
  metadata: { akonta_business_id: "biz_1" },
  customer: {
    id: 181_873_746,
    first_name: "Ama",
    last_name: "Mensah",
    email: "Ama@Example.com",
    customer_code: "CUS_xnxdt6s1zg1f4nx",
    phone: "",
  },
};

export const rawCustomer = {
  id: 181_873_746,
  first_name: "Ama",
  last_name: null,
  email: "ama@example.com",
  customer_code: "CUS_xnxdt6s1zg1f4nx",
  phone: "+233200000000",
  createdAt: "2026-12-01T08:00:00.000Z",
};

export const rawSettlement = {
  id: 3_090_024,
  status: "success",
  currency: "GHS",
  total_amount: 49_024,
  total_fees: 976,
  total_processed: 50_000,
  settlement_date: "2026-12-12T00:00:00.000Z",
};

export function page<T>(data: T[], meta: { page?: number; pageCount?: number; total?: number } = {}) {
  return {
    status: true,
    message: "Retrieved",
    data,
    meta: { page: meta.page ?? 1, pageCount: meta.pageCount ?? 1, total: meta.total ?? data.length, perPage: 50 },
  };
}

export function one<T>(data: T) {
  return { status: true, message: "Retrieved", data };
}
