import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { money } from "../format.js";
import {
  majorAmountInput,
  pageInput,
  pageSummary,
  parsePeriod,
  periodInput,
  registerReadTool,
  toMinorUnits,
  type ToolContext,
} from "./shared.js";
import { transactionView } from "./views.js";

const customerInput = z
  .string()
  .trim()
  .min(1)
  .max(320)
  .describe("A customer's email address or Paystack customer code (CUS_…).");

export function registerTransactionTools(server: McpServer, { client, mode }: ToolContext): void {
  registerReadTool(
    server,
    "list_transactions",
    {
      title: "List transactions",
      description:
        "Lists Paystack transactions, newest first, one page at a time. Filter by status, period, customer or exact amount. " +
        "Use transaction_totals instead of adding pages up when you need a total.",
      inputSchema: {
        ...periodInput,
        ...pageInput,
        status: z.enum(["success", "failed", "abandoned"]).optional().describe("Only transactions with this status."),
        customer: customerInput.optional(),
        amount: majorAmountInput.optional().describe("Only transactions of exactly this amount, in major units (250.5 = GHS 250.50)."),
      },
    },
    async ({ from, to, page, perPage, status, customer, amount }) => {
      // Paystack filters by its numeric customer id, so an email or code is looked up first.
      const customerId = customer === undefined ? undefined : (await client.fetchCustomer(customer)).id;
      const result = await client.listTransactions({
        ...parsePeriod(from, to),
        page,
        perPage,
        status,
        customerId,
        amountMinor: amount === undefined ? undefined : toMinorUnits(amount),
      });
      return {
        mode,
        ...pageSummary(result, result.items.length),
        transactions: result.items.map(transactionView),
      };
    },
  );

  registerReadTool(
    server,
    "find_transaction",
    {
      title: "Find a transaction",
      description:
        "Fetches one Paystack transaction by its reference or its numeric id (give exactly one), with its status, amount, fee and payer.",
      inputSchema: {
        reference: z.string().trim().min(1).max(200).optional().describe("The transaction reference."),
        id: z.string().trim().regex(/^\d{1,20}$/, "must be a numeric Paystack id").optional().describe("Paystack's numeric transaction id."),
      },
    },
    async ({ reference, id }) => {
      if (reference !== undefined && id === undefined) {
        return { mode, transaction: transactionView(await client.verifyTransaction(reference)) };
      }
      if (id !== undefined && reference === undefined) {
        return { mode, transaction: transactionView(await client.fetchTransaction(id)) };
      }
      throw new RangeError("Give exactly one of reference or id.");
    },
  );

  registerReadTool(
    server,
    "transaction_totals",
    {
      title: "Transaction totals",
      description:
        "Totals for a period straight from Paystack: how many transactions there were, the successful volume per currency, " +
        "and money collected but not yet paid out. Leave the period out for all time.",
      inputSchema: { ...periodInput },
    },
    async ({ from, to }) => {
      const totals = await client.transactionTotals(parsePeriod(from, to));
      return {
        mode,
        transactionCount: totals.transactionCount,
        volume: totals.volume.map(({ currency, amountMinor }) => money(amountMinor, currency)),
        pendingPayout: totals.pendingPayout.map(({ currency, amountMinor }) => money(amountMinor, currency)),
      };
    },
  );
}
