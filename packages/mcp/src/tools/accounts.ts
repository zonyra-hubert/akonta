import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { money } from "../format.js";
import { pageInput, pageSummary, parsePeriod, periodInput, registerReadTool, type ToolContext } from "./shared.js";
import { customerView, settlementView } from "./views.js";

/** Customer, balance and payout tools: who pays, what Paystack holds, and what reached the bank. */
export function registerAccountTools(server: McpServer, { client, mode }: ToolContext): void {
  registerReadTool(
    server,
    "list_customers",
    {
      title: "List customers",
      description: "Lists Paystack customers, newest first, one page at a time, optionally only those created in a period.",
      inputSchema: { ...periodInput, ...pageInput },
    },
    async ({ from, to, page, perPage }) => {
      const result = await client.listCustomers({ ...parsePeriod(from, to), page, perPage });
      return { mode, ...pageSummary(result, result.items.length), customers: result.items.map(customerView) };
    },
  );

  registerReadTool(
    server,
    "get_customer",
    {
      title: "Get a customer",
      description: "Fetches one Paystack customer by email address or customer code (CUS_…).",
      inputSchema: {
        customer: z.string().trim().min(1).max(320).describe("The customer's email address or Paystack customer code (CUS_…)."),
      },
    },
    async ({ customer }) => ({ mode, customer: customerView(await client.fetchCustomer(customer)) }),
  );

  registerReadTool(
    server,
    "get_balance",
    {
      title: "Get balance",
      description: "What Paystack currently holds for this account, per currency, before it is paid out to the bank.",
      inputSchema: {},
    },
    async () => {
      const balances = await client.fetchBalances();
      return { mode, balances: balances.map(({ currency, balanceMinor }) => money(balanceMinor, currency)) };
    },
  );

  registerReadTool(
    server,
    "list_settlements",
    {
      title: "List settlements",
      description:
        "Lists payouts from Paystack to the bank, one page at a time, optionally in a period: what reached the bank (net), " +
        "Paystack's fees and the gross they came from.",
      inputSchema: { ...periodInput, ...pageInput },
    },
    async ({ from, to, page, perPage }) => {
      const result = await client.listSettlements({ ...parsePeriod(from, to), page, perPage });
      return { mode, ...pageSummary(result, result.items.length), settlements: result.items.map(settlementView) };
    },
  );
}
