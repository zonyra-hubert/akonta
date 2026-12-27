/**
 * Drives paystack-mcp the way an MCP client does: starts the built server over stdio, lists its
 * tools, then asks for this month's totals and prints the answer.
 *
 *   pnpm --filter @zonyra-hubert/paystack-mcp build
 *   PAYSTACK_SECRET_KEY=sk_test_… node packages/mcp/examples/totals.ts
 *
 * Needs Node 22.18+ (it runs this TypeScript file directly). PAYSTACK_BASE_URL, if set, is
 * passed through too, so it can run against a local stub instead of Paystack.
 */
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";

const secretKey = process.env.PAYSTACK_SECRET_KEY;
if (!secretKey) {
  console.error("Set PAYSTACK_SECRET_KEY to a Paystack test key (sk_test_…) first.");
  process.exit(1);
}

const cliPath = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

// The SDK hands the server only a minimal environment, so the key has to be passed explicitly,
// exactly as a client's "env" block does.
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [cliPath],
  env: {
    ...getDefaultEnvironment(),
    PAYSTACK_SECRET_KEY: secretKey,
    ...(process.env.PAYSTACK_BASE_URL ? { PAYSTACK_BASE_URL: process.env.PAYSTACK_BASE_URL } : {}),
  },
});

const client = new Client({ name: "paystack-mcp-example", version: "1.0.0" });
await client.connect(transport);

try {
  const { tools } = await client.listTools();
  console.log(`Tools: ${tools.map((tool) => tool.name).join(", ")}`);

  // Periods are UTC, which is also Ghana time; a month starts on its first day.
  const from = `${new Date().toISOString().slice(0, 7)}-01`;
  const result = await client.callTool({ name: "transaction_totals", arguments: { from } });

  if (result.isError) {
    console.error("The server answered with an error:", JSON.stringify(result.content));
    process.exitCode = 1;
  } else {
    console.log(`Totals since ${from}:`);
    console.log(JSON.stringify(result.structuredContent, null, 2));
  }
} finally {
  await client.close();
}
