import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAccountTools } from "./tools/accounts.js";
import { registerTransactionTools } from "./tools/transactions.js";
import type { ToolContext } from "./tools/shared.js";
import { SERVER_NAME, SERVER_VERSION } from "./version.js";

/** Guidance clients pass to the model alongside the tool list. */
const INSTRUCTIONS =
  "Read-only access to one Paystack account. Amounts come as { minor, currency, formatted }: quote `formatted`, " +
  "and use `minor` (whole pesewas for GHS) for any arithmetic. Every result says whether it is test or live data. " +
  "Nothing here can charge, refund or change anything.";

/**
 * Builds the MCP server with every read-only Paystack tool registered. Transport-agnostic: the
 * CLI connects it to stdio, tests to an in-memory transport.
 */
export function createPaystackMcpServer(context: ToolContext): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: INSTRUCTIONS });
  registerTransactionTools(server, context);
  registerAccountTools(server, context);
  return server;
}
