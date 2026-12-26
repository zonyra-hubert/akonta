import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it } from "vitest";
import { createPaystackReadClient } from "./client.js";
import { createPaystackMcpServer } from "./server.js";
import { fakeFetch, jsonResponse } from "./testing/fake-fetch.js";
import { one, page, rawCustomer, rawSettlement, rawTransaction } from "./testing/fixtures.js";
import { SERVER_NAME, SERVER_VERSION } from "./version.js";

const SECRET = "sk_test_0123456789abcdef0123456789abcdef01234567";

/** Routes Paystack paths to canned answers; anything else is a 404. */
type Routes = Record<string, (url: URL) => Response>;

const defaultRoutes: Routes = {
  "/transaction": () => jsonResponse(200, page([rawTransaction], { total: 41, pageCount: 3 })),
  "/transaction/4099260516": () => jsonResponse(200, one(rawTransaction)),
  "/transaction/verify/akt-mj3k2c1x-9f2c4e7a": () => jsonResponse(200, one(rawTransaction)),
  "/transaction/totals": () =>
    jsonResponse(
      200,
      one({
        total_transactions: 3,
        total_volume_by_currency: [{ currency: "GHS", amount: 75_050 }],
        pending_transfers_by_currency: [{ currency: "GHS", amount: 25_000 }],
      }),
    ),
  "/customer": () => jsonResponse(200, page([rawCustomer])),
  "/customer/ama%40example.com": () => jsonResponse(200, one(rawCustomer)),
  "/balance": () => jsonResponse(200, one([{ currency: "GHS", balance: 120_050 }])),
  "/settlement": () => jsonResponse(200, page([rawSettlement])),
};

const clients: Client[] = [];

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

async function connect(routes: Routes = defaultRoutes, mode: "test" | "live" = "test") {
  const fetchMock = fakeFetch((url) => {
    const route = routes[url.pathname];
    return route ? route(url) : jsonResponse(404, { status: false, message: "Not found" });
  });
  const paystack = createPaystackReadClient({ secretKey: SECRET, baseUrl: "https://api.example.com", timeoutMs: 1_000, fetch: fetchMock });
  const server = createPaystackMcpServer({ client: paystack, mode });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  clients.push(client);
  return { client, fetchMock };
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  return (await client.callTool({ name, arguments: args })) as CallToolResult;
}

function textOf(result: CallToolResult): string {
  const [first] = result.content;
  if (first?.type !== "text") throw new Error("expected a text result");
  return first.text;
}

describe("paystack-mcp server", () => {
  it("introduces itself with its name, version and instructions", async () => {
    const { client } = await connect();
    expect(client.getServerVersion()).toMatchObject({ name: SERVER_NAME, version: SERVER_VERSION });
    expect(client.getInstructions()).toContain("Read-only");
  });

  it("lists exactly the read-only tools, each annotated as such", async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "find_transaction",
      "get_balance",
      "get_customer",
      "list_customers",
      "list_settlements",
      "list_transactions",
      "transaction_totals",
    ]);
    for (const tool of tools) {
      expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      expect(tool.description).toBeTruthy();
    }
  });

  it("never calls Paystack with anything but GET", async () => {
    const { client, fetchMock } = await connect();
    await call(client, "list_transactions");
    await call(client, "find_transaction", { reference: "akt-mj3k2c1x-9f2c4e7a" });
    await call(client, "get_balance");
    await call(client, "list_settlements");
    for (const [, init] of fetchMock.mock.calls) expect(init?.method).toBe("GET");
  });

  describe("list_transactions", () => {
    it("returns a page with money as exact minor units and quotable text", async () => {
      const { client, fetchMock } = await connect();
      const result = await call(client, "list_transactions", { status: "success", from: "2026-12-01", to: "2026-12-31" });

      const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
      expect(url.searchParams.get("from")).toBe("2026-12-01T00:00:00.000Z");
      expect(url.searchParams.get("to")).toBe("2026-12-31T23:59:59.999Z");
      expect(url.searchParams.get("perPage")).toBe("20");
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({
        mode: "test",
        page: 1,
        pageCount: 3,
        total: 41,
        shown: 1,
        hasMore: true,
        transactions: [
          {
            reference: "akt-mj3k2c1x-9f2c4e7a",
            amount: { minor: 25_000, currency: "GHS", formatted: "GHS 250.00" },
            fees: { minor: 488, currency: "GHS", formatted: "GHS 4.88" },
            paidAt: "2026-12-11T10:15:22.000Z",
            customer: { email: "ama@example.com", name: "Ama Mensah" },
          },
        ],
      });
      expect(JSON.parse(textOf(result))).toEqual(result.structuredContent);
    });

    it("looks the customer up and filters by their Paystack id and an exact amount", async () => {
      const { client, fetchMock } = await connect();
      await call(client, "list_transactions", { customer: "ama@example.com", amount: 19.99 });

      const listUrl = new URL(String(fetchMock.mock.calls[1]?.[0]));
      expect(listUrl.pathname).toBe("/transaction");
      expect(listUrl.searchParams.get("customer")).toBe("181873746");
      expect(listUrl.searchParams.get("amount")).toBe("1999");
    });

    it("rejects an amount with fractions of a pesewa before calling Paystack", async () => {
      const { client, fetchMock } = await connect();
      const result = await call(client, "list_transactions", { amount: 10.005 });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("two decimal places");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("explains a backwards period", async () => {
      const { client } = await connect();
      const result = await call(client, "list_transactions", { from: "2026-12-31", to: "2026-12-01" });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("starts after it ends");
    });

    it("refuses dates it cannot read", async () => {
      const { client } = await connect();
      const result = await call(client, "list_transactions", { from: "last week" });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("YYYY-MM-DD");
    });
  });

  describe("find_transaction", () => {
    it("finds by reference or by id", async () => {
      const { client } = await connect();
      const byReference = await call(client, "find_transaction", { reference: "akt-mj3k2c1x-9f2c4e7a" });
      const byId = await call(client, "find_transaction", { id: "4099260516" });
      expect(byReference.structuredContent).toEqual(byId.structuredContent);
      expect(byId.structuredContent).toMatchObject({ transaction: { id: "4099260516", status: "success" } });
    });

    it("needs exactly one of reference or id", async () => {
      const { client } = await connect();
      for (const args of [{}, { reference: "akt-mj3k2c1x-9f2c4e7a", id: "4099260516" }]) {
        const result = await call(client, "find_transaction", args);
        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("exactly one");
      }
    });

    it("says plainly when Paystack has no such transaction", async () => {
      const { client } = await connect();
      const result = await call(client, "find_transaction", { reference: "nope-123456" });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("no record");
    });
  });

  it("reports totals per currency", async () => {
    const { client } = await connect();
    const result = await call(client, "transaction_totals", { from: "2026-12-01" });
    expect(result.structuredContent).toEqual({
      mode: "test",
      transactionCount: 3,
      volume: [{ minor: 75_050, currency: "GHS", formatted: "GHS 750.50" }],
      pendingPayout: [{ minor: 25_000, currency: "GHS", formatted: "GHS 250.00" }],
    });
  });

  it("lists and fetches customers", async () => {
    const { client } = await connect();
    const list = await call(client, "list_customers", { perPage: 5 });
    const one = await call(client, "get_customer", { customer: "ama@example.com" });
    expect(list.structuredContent).toMatchObject({ customers: [{ code: "CUS_xnxdt6s1zg1f4nx" }], hasMore: false });
    expect(one.structuredContent).toMatchObject({ customer: { email: "ama@example.com", name: "Ama" } });
  });

  it("reports balances and settlements, marking live data as live", async () => {
    const { client } = await connect(defaultRoutes, "live");
    const balance = await call(client, "get_balance");
    const settlements = await call(client, "list_settlements", { from: "2026-12-01" });

    expect(balance.structuredContent).toEqual({
      mode: "live",
      balances: [{ minor: 120_050, currency: "GHS", formatted: "GHS 1,200.50" }],
    });
    expect(settlements.structuredContent).toMatchObject({
      mode: "live",
      settlements: [{ net: { formatted: "GHS 490.24" }, fees: { minor: 976 }, gross: { minor: 50_000 } }],
    });
  });

  it("turns a rejected key into an actionable message without the key", async () => {
    const { client } = await connect({ "/balance": () => jsonResponse(401, { status: false, message: "Invalid key" }) });
    const result = await call(client, "get_balance");
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("PAYSTACK_SECRET_KEY");
    expect(textOf(result)).not.toContain(SECRET);
  });
});
