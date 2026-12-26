import { describe, expect, it } from "vitest";
import { createPaystackReadClient, customerKey, pathSegment } from "./client.js";
import { PaystackError } from "./errors.js";
import { callAt, fakeFetch, jsonResponse } from "./testing/fake-fetch.js";
import { one, page, rawCustomer, rawSettlement, rawTransaction } from "./testing/fixtures.js";

const SECRET = "sk_test_0123456789abcdef0123456789abcdef01234567";

function clientWith(respond: (url: URL) => Response) {
  const fetchMock = fakeFetch(respond);
  const client = createPaystackReadClient({
    secretKey: SECRET,
    baseUrl: "https://api.example.com",
    timeoutMs: 1_000,
    fetch: fetchMock,
  });
  return { client, fetchMock };
}

describe("listTransactions", () => {
  it("sends the filters and maps each transaction", async () => {
    const { client, fetchMock } = clientWith(() => jsonResponse(200, page([rawTransaction], { total: 31, pageCount: 2 })));
    const result = await client.listTransactions({
      page: 1,
      perPage: 20,
      status: "success",
      from: new Date("2026-12-01T00:00:00Z"),
      to: new Date("2026-12-31T23:59:59.999Z"),
      customerId: "181873746",
      amountMinor: 25_000,
    });

    const { url } = callAt(fetchMock);
    expect(url.pathname).toBe("/transaction");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      page: "1",
      perPage: "20",
      status: "success",
      from: "2026-12-01T00:00:00.000Z",
      to: "2026-12-31T23:59:59.999Z",
      customer: "181873746",
      amount: "25000",
    });
    expect(result).toEqual({
      page: 1,
      pageCount: 2,
      total: 31,
      items: [
        {
          id: "4099260516",
          reference: "akt-mj3k2c1x-9f2c4e7a",
          status: "success",
          currency: "GHS",
          amountMinor: 25_000,
          feesMinor: 488,
          channel: "mobile_money",
          gatewayResponse: "Approved",
          paidAt: new Date("2026-12-11T10:15:22.000Z"),
          createdAt: new Date("2026-12-11T10:14:01.000Z"),
          customer: { email: "ama@example.com", code: "CUS_xnxdt6s1zg1f4nx", name: "Ama Mensah" },
        },
      ],
    });
  });

  it("reads unpaid transactions with no fee, date or customer", async () => {
    const abandoned = { ...rawTransaction, status: "abandoned", fees: null, paid_at: null, customer: null, channel: "" };
    const { client } = clientWith(() => jsonResponse(200, page([abandoned])));
    const [item] = (await client.listTransactions({ page: 1, perPage: 10 })).items;

    expect(item).toMatchObject({ feesMinor: null, paidAt: null, customer: null, channel: null });
  });

  it("refuses bad paging or a backwards period before calling Paystack", async () => {
    const { client, fetchMock } = clientWith(() => jsonResponse(200, page([])));
    await expect(client.listTransactions({ page: 0, perPage: 10 })).rejects.toThrow(RangeError);
    await expect(client.listTransactions({ page: 1, perPage: 101 })).rejects.toThrow(RangeError);
    await expect(
      client.listTransactions({ page: 1, perPage: 10, from: new Date("2026-12-02"), to: new Date("2026-12-01") }),
    ).rejects.toThrow("from must not be after to");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a transaction with a fractional amount", async () => {
    const { client } = clientWith(() => jsonResponse(200, page([{ ...rawTransaction, amount: 250.5 }])));
    await expect(client.listTransactions({ page: 1, perPage: 10 })).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
});

describe("fetchTransaction and verifyTransaction", () => {
  it("fetches by id", async () => {
    const { client, fetchMock } = clientWith(() => jsonResponse(200, one(rawTransaction)));
    expect((await client.fetchTransaction("4099260516")).reference).toBe("akt-mj3k2c1x-9f2c4e7a");
    expect(callAt(fetchMock).url.pathname).toBe("/transaction/4099260516");
  });

  it("looks up by reference with a GET to verify", async () => {
    const { client, fetchMock } = clientWith(() => jsonResponse(200, one(rawTransaction)));
    expect((await client.verifyTransaction("akt-mj3k2c1x-9f2c4e7a")).id).toBe("4099260516");
    const { url, init } = callAt(fetchMock);
    expect(url.pathname).toBe("/transaction/verify/akt-mj3k2c1x-9f2c4e7a");
    expect(init.method).toBe("GET");
  });

  it("passes NOT_FOUND through", async () => {
    const { client } = clientWith(() => jsonResponse(404, { status: false, message: "Transaction not found" }));
    const error = await client.verifyTransaction("missing-ref").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PaystackError);
    expect(error).toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("transactionTotals", () => {
  it("maps volume and pending payouts per currency", async () => {
    const { client, fetchMock } = clientWith(() =>
      jsonResponse(
        200,
        one({
          total_transactions: 12,
          total_volume: 150_000,
          total_volume_by_currency: [{ currency: "GHS", amount: 150_000 }],
          pending_transfers: 20_000,
          pending_transfers_by_currency: [{ currency: "GHS", amount: 20_000 }],
        }),
      ),
    );
    const totals = await client.transactionTotals({ from: new Date("2026-12-01T00:00:00Z") });

    expect(Object.fromEntries(callAt(fetchMock).url.searchParams)).toEqual({ from: "2026-12-01T00:00:00.000Z" });
    expect(totals).toEqual({
      transactionCount: 12,
      volume: [{ currency: "GHS", amountMinor: 150_000 }],
      pendingPayout: [{ currency: "GHS", amountMinor: 20_000 }],
    });
  });

  it("treats missing per-currency lists as empty", async () => {
    const { client } = clientWith(() => jsonResponse(200, one({ total_transactions: 0 })));
    expect(await client.transactionTotals({})).toEqual({ transactionCount: 0, volume: [], pendingPayout: [] });
  });
});

describe("customers", () => {
  it("lists customers by period", async () => {
    const { client, fetchMock } = clientWith(() => jsonResponse(200, page([rawCustomer])));
    const result = await client.listCustomers({ page: 2, perPage: 5 });

    expect(Object.fromEntries(callAt(fetchMock).url.searchParams)).toEqual({ page: "2", perPage: "5" });
    expect(result.items[0]).toEqual({
      id: "181873746",
      email: "ama@example.com",
      code: "CUS_xnxdt6s1zg1f4nx",
      name: "Ama",
      phone: "+233200000000",
      createdAt: new Date("2026-12-01T08:00:00.000Z"),
    });
  });

  it("fetches by code or by URL-encoded, lower-cased email", async () => {
    const { client, fetchMock } = clientWith(() => jsonResponse(200, one(rawCustomer)));
    await client.fetchCustomer("CUS_xnxdt6s1zg1f4nx");
    await client.fetchCustomer(" Ama+Shop@Example.com ");

    expect(callAt(fetchMock, 0).url.pathname).toBe("/customer/CUS_xnxdt6s1zg1f4nx");
    expect(callAt(fetchMock, 1).url.pathname).toBe("/customer/ama%2Bshop%40example.com");
  });
});

describe("balances and settlements", () => {
  it("reads balances per currency", async () => {
    const { client } = clientWith(() => jsonResponse(200, one([{ currency: "GHS", balance: 120_050 }])));
    expect(await client.fetchBalances()).toEqual([{ currency: "GHS", balanceMinor: 120_050 }]);
  });

  it("lists settlements, keeping missing gross and fees as null", async () => {
    const partial = { ...rawSettlement, id: 2, total_fees: null, total_processed: undefined, settlement_date: null };
    const { client, fetchMock } = clientWith(() => jsonResponse(200, page([rawSettlement, partial])));
    const result = await client.listSettlements({ page: 1, perPage: 50, to: new Date("2026-12-31T00:00:00Z") });

    expect(callAt(fetchMock).url.pathname).toBe("/settlement");
    expect(result.items).toEqual([
      {
        id: "3090024",
        status: "success",
        currency: "GHS",
        netMinor: 49_024,
        feesMinor: 976,
        grossMinor: 50_000,
        settledAt: new Date("2026-12-12T00:00:00.000Z"),
      },
      { id: "2", status: "success", currency: "GHS", netMinor: 49_024, feesMinor: null, grossMinor: null, settledAt: null },
    ]);
  });
});

describe("path safety", () => {
  it.each(["../balance", "a/b", "ref?x=1", "", "a b", "x".repeat(201)])("refuses %j as a path segment", (value) => {
    expect(() => pathSegment(value)).toThrow(RangeError);
  });

  it.each(["not-an-email", "CUS_", "cus/abc", "a@b"])("refuses %j as a customer key", (value) => {
    expect(() => customerKey(value)).toThrow(RangeError);
  });
});
