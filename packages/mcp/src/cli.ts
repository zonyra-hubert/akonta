#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { main } from "./main.js";

/** Logs go to stderr: stdout carries the MCP protocol when a client launches us over stdio. */
const log = (line: string) => process.stderr.write(`${line}\n`);

const result = await main({ env: process.env, log, transport: new StdioServerTransport() });

if (!result.ok) {
  process.exit(result.exitCode);
}

const { close } = result;
let closing = false;
const shutdown = () => {
  if (closing) return;
  closing = true;
  close()
    .catch((error: unknown) => log(`paystack-mcp: error while closing: ${String(error)}`))
    .finally(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
// The client closing our stdin means the session is over.
process.stdin.on("end", shutdown);
