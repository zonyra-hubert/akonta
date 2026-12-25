import { describe, expect, it, vi } from "vitest";
import { createPaystackClient } from "./client.js";
import { PaystackError } from "./errors.js";

const SECRET = "sk_test_0123456789abcdef0123456789abcdef01234567";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function clientAnswering(body: unknown, status = 200) {
  const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(status, body));
  return { client: createPaystackClient({ secretKey: SECRET, fetch: fetchImpl }), fetchImpl };
}

async function captureError(promise: Promise<unknown>): Promise<PaystackError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof PaystackError) return error;
    throw error;
  }
  throw new Error("expected the promise to reject");
}

const FROM = new Date("2026-12-01T00:00:00.000Z");
const TO = new Date("2026-12-15T00:00:00.000Z");

const settlementRow = {
  id: 3_090_021,
  domain: "test",
  status: "success",
  currency: "GHS",
  integration: 100_032,
  total_amount: 48_530,
  effective_amount: 48_530,
  total_fees: 1_470,
  total_processed: 50_000,
  deductions: null,
  settlement_date: "2026-12-03T00:00:00.000Z",
  createdAt: "2026-12-02T22:10:00.000Z",
};

const transactionRow = {
  id: 4_099_260_516,
  reference: "akt-abc123def456",
  status: "success",
  amount: 30_000,
  fees: 882,
  currency: "GHS",
  channel: "mobile_money",
  paid_at: "2026-12-02T09:15:00.000Z",
  customer: { email: "kofi@example.com" },
};

describe("listSettlements", () => {
  it("asks for one page between two moments and maps each settlement", async () => {
    const { client, fetchImpl } = clientAnswering({
      status: true,
      message: "Settlements retrieved",
      data: [settlementRow],
      meta: { total: 1, skipped: 0, perPage: 100, page: 1, pageCount: 1 },
    });

    const page = await client.listSettlements({ from: FROM, to: TO });

    expect(page).toEqual({
      page: 1,
      pageCount: 1,
      items: [
        {
          id: "3090021",
          status: "success",
          currency: "GHS",
          netPesewas: 48_530,
          feesPesewas: 1_470,
          grossPesewas: 50_000,
          settledAt: new Date("2026-12-03T00:00:00.000Z"),
        },
      ],
    });
    const [url, init] = fetchImpl.mock.calls[0]!;
    const parsed = new URL(url as string);
    expect(parsed.pathname).toBe("/settlement");
    expect(Object.fromEntries(parsed.searchParams)).toEqual({
      from: FROM.toISOString(),
      to: TO.toISOString(),
      page: "1",
      perPage: "100",
    });
    expect(init?.method).toBe("GET");
    expect(init?.headers).toMatchObject({ Authorization: `Bearer ${SECRET}` });
  });

  it("passes the page and page size through", async () => {
    const { client, fetchImpl } = clientAnswering({ status: true, data: [], meta: { page: 3, pageCount: 4 } });
    await client.listSettlements({ from: FROM, to: TO, page: 3, perPage: 20 });
    const parsed = new URL(fetchImpl.mock.calls[0]![0] as string);
    expect(parsed.searchParams.get("page")).toBe("3");
    expect(parsed.searchParams.get("perPage")).toBe("20");
  });

  it("reads page numbers Paystack sends as strings", async () => {
    const { client } = clientAnswering({ status: true, data: [], meta: { page: "2", pageCount: "5" } });
    await expect(client.listSettlements({ from: FROM, to: TO, page: 2 })).resolves.toEqual({
      items: [],
      page: 2,
      pageCount: 5,
    });
  });

  it("keeps missing totals as null and falls back to createdAt for the date", async () => {
    const { client } = clientAnswering({
      status: true,
      data: [{ ...settlementRow, total_fees: null, total_processed: undefined, settlement_date: null }],
      meta: { page: 1, pageCount: 1 },
    });
    const [settlement] = (await client.listSettlements({ from: FROM, to: TO })).items;
    expect(settlement).toMatchObject({
      feesPesewas: null,
      grossPesewas: null,
      settledAt: new Date("2026-12-02T22:10:00.000Z"),
    });
  });

  it("refuses a range that ends before it starts, without calling Paystack", async () => {
    const { client, fetchImpl } = clientAnswering({});
    const error = await captureError(client.listSettlements({ from: TO, to: FROM }));
    expect(error.code).toBe("INVALID_REQUEST");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses page sizes Paystack would not honour", async () => {
    const { client } = clientAnswering({});
    const error = await captureError(client.listSettlements({ from: FROM, to: TO, perPage: 500 }));
    expect(error.code).toBe("INVALID_REQUEST");
  });

  it("rejects a settlement whose amount is not whole pesewas", async () => {
    const { client } = clientAnswering({
      status: true,
      data: [{ ...settlementRow, total_amount: 485.3 }],
      meta: { page: 1, pageCount: 1 },
    });
    const error = await captureError(client.listSettlements({ from: FROM, to: TO }));
    expect(error.code).toBe("INVALID_RESPONSE");
  });

  it("rejects a list without page meta, since paging would be guesswork", async () => {
    const { client } = clientAnswering({ status: true, data: [settlementRow] });
    const error = await captureError(client.listSettlements({ from: FROM, to: TO }));
    expect(error.code).toBe("INVALID_RESPONSE");
  });

  it("maps a refused key to AUTHENTICATION_FAILED", async () => {
    const { client } = clientAnswering({ status: false, message: "Invalid key" }, 401);
    const error = await captureError(client.listSettlements({ from: FROM, to: TO }));
    expect(error.code).toBe("AUTHENTICATION_FAILED");
  });
});

describe("listSettlementTransactions", () => {
  it("lists one page of a settlement's transactions", async () => {
    const { client, fetchImpl } = clientAnswering({
      status: true,
      data: [transactionRow],
      meta: { page: 1, pageCount: 1, total: 1 },
    });

    const page = await client.listSettlementTransactions("3090021");

    expect(page.items).toEqual([
      {
        reference: "akt-abc123def456",
        status: "success",
        currency: "GHS",
        amountPesewas: 30_000,
        feesPesewas: 882,
        channel: "mobile_money",
        paidAt: new Date("2026-12-02T09:15:00.000Z"),
      },
    ]);
    const parsed = new URL(fetchImpl.mock.calls[0]![0] as string);
    expect(parsed.pathname).toBe("/settlement/3090021/transactions");
    expect(parsed.searchParams.get("perPage")).toBe("100");
  });

  it("reads missing fees as 0 and camelCase paidAt", async () => {
    const { client } = clientAnswering({
      status: true,
      data: [{ ...transactionRow, fees: null, paid_at: undefined, paidAt: "2026-12-02T10:00:00.000Z", channel: "" }],
      meta: { page: 1, pageCount: 1 },
    });
    const [transaction] = (await client.listSettlementTransactions("3090021")).items;
    expect(transaction).toMatchObject({
      feesPesewas: 0,
      channel: null,
      paidAt: new Date("2026-12-02T10:00:00.000Z"),
    });
  });

  it.each(["", "../balance", "30 90", "a".repeat(101)])("refuses the settlement id %j", async (id) => {
    const { client, fetchImpl } = clientAnswering({});
    const error = await captureError(client.listSettlementTransactions(id));
    expect(error.code).toBe("INVALID_REQUEST");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects a transaction with no reference", async () => {
    const { client } = clientAnswering({
      status: true,
      data: [{ ...transactionRow, reference: "" }],
      meta: { page: 1, pageCount: 1 },
    });
    const error = await captureError(client.listSettlementTransactions("3090021"));
    expect(error.code).toBe("INVALID_RESPONSE");
  });
});
