# paystack-mcp

A [Model Context Protocol](https://modelcontextprotocol.io) server that gives Claude (or any MCP client) **read-only** access to a Paystack account: transactions, totals, customers, balances and settlements. Built on the official MCP TypeScript SDK; extracted from [Akonta](https://github.com/zonyra-hubert/akonta), whose agent needed the same answers.

The npm package is **`@zonyra-hubert/paystack-mcp`** (the unscoped `paystack-mcp` name belongs to an unrelated package); the command it installs is still `paystack-mcp`, and so is the name it reports to MCP clients.

## Quick start

You need Node.js 22 or newer and a Paystack **test** secret key: in the Paystack dashboard, switch to *Test Mode*, then *Settings → API Keys & Webhooks* and copy the key that starts with `sk_test_`.

```bash
npx -y @zonyra-hubert/paystack-mcp --version
```

The server speaks MCP over stdio, so an MCP client normally starts it for you (below). To try the tools by hand first, open it in the MCP Inspector:

```bash
PAYSTACK_SECRET_KEY=sk_test_… npx @modelcontextprotocol/inspector npx -y @zonyra-hubert/paystack-mcp
```

## Use it with Claude Desktop

1. Open Claude Desktop's config file. From the app: *Settings → Developer → Edit Config*. Or directly:
   - macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
   - Windows: `%APPDATA%\Claude\claude_desktop_config.json`
2. Add a `paystack` entry under `mcpServers` (merge it with any servers already there), with your test key in `env`. This is [examples/claude_desktop_config.json](./examples/claude_desktop_config.json):

   ```json
   {
     "mcpServers": {
       "paystack": {
         "command": "npx",
         "args": ["-y", "@zonyra-hubert/paystack-mcp"],
         "env": {
           "PAYSTACK_SECRET_KEY": "sk_test_replace_with_your_test_secret_key"
         }
       }
     }
   }
   ```

3. Quit Claude Desktop completely and open it again. The seven tools appear under the tools (search and tools) menu in a new chat, and Claude asks before using each one the first time.

The key lives only in that file on your machine and in the server's environment: tools never return it and the server never logs it. To read live data instead, put an `sk_live_` key there and add `"PAYSTACK_ALLOW_LIVE": "true"` to `env`; do that only once you are happy with what the assistant does with test data.

## Use it with other MCP clients

**Claude Code.** Add it for yourself, across projects:

```bash
claude mcp add paystack --scope user -e PAYSTACK_SECRET_KEY=sk_test_… -- npx -y @zonyra-hubert/paystack-mcp
```

Or share it with a team through a project's `.mcp.json` ([examples/mcp.json](./examples/mcp.json)). It reads the key from each person's own environment with `${PAYSTACK_SECRET_KEY}`, so the file can be committed without a key in it.

**Cursor, Windsurf and other clients** that use the same `mcpServers` format (Cursor: `~/.cursor/mcp.json`, or `.cursor/mcp.json` in a project) take the Claude Desktop entry as it is.

**From a checkout** instead of npm, build once and point the client at the built CLI with an absolute path ([examples/local-checkout.json](./examples/local-checkout.json)):

```json
{ "command": "node", "args": ["/absolute/path/to/akonta/packages/mcp/dist/cli.js"] }
```

## Configuration

| Variable | Required | Meaning |
| --- | --- | --- |
| `PAYSTACK_SECRET_KEY` | yes | A Paystack secret key. Test keys (`sk_test_…`) work out of the box. |
| `PAYSTACK_ALLOW_LIVE` | no | Set to `true` to accept a live key (`sk_live_…`). Off by default, so real customers' data is only ever shared with a model on purpose. |
| `PAYSTACK_TIMEOUT_MS` | no | Per-request timeout, 1000 to 60000 ms. Default 10000. |
| `PAYSTACK_BASE_URL` | no | Another API origin, e.g. a local stub. Must be `https`, or `http` on localhost. |

A bad configuration stops the server before it starts, with every problem listed on stderr (the key itself is never printed).

## Tools

All tools only read. Each is annotated `readOnlyHint: true`, and the HTTP layer underneath can only send `GET`s, so nothing here can charge, refund or change anything.

| Tool | What it answers |
| --- | --- |
| `list_transactions` | Transactions, newest first, a page at a time; filter by `status` (`success`, `failed`, `abandoned`), `from`/`to`, `customer` (email or `CUS_…` code) or exact `amount` |
| `find_transaction` | One transaction by `reference` or numeric `id` |
| `transaction_totals` | How many transactions, successful volume and money not yet paid out, per currency, for a period |
| `list_customers` | Customers, newest first, optionally created in a period |
| `get_customer` | One customer by email or `CUS_…` code |
| `get_balance` | What Paystack holds for the account now, per currency |
| `list_settlements` | Payouts to the bank: net, fees and gross |

### Conventions

- **Money is exact.** Every amount comes as `{ "minor": 25000, "currency": "GHS", "formatted": "GHS 250.00" }`. `minor` is whole pesewas (kobo, cents), straight from Paystack and never converted through floating point; `formatted` is what a model should quote. Amounts you pass in (`amount: 250.5`) are major units with at most two decimals.
- **Periods are UTC**, which is also Ghana time. `from` and `to` take `YYYY-MM-DD` or an ISO-8601 date-time; a bare `to` date covers that whole day.
- **Lists say when there is more.** Each page carries `page`, `pageCount`, `total`, `shown` and `hasMore`. For sums, use `transaction_totals` rather than adding pages up.
- **Every result says `mode`** (`test` or `live`), so an answer never passes test data off as real.
- **Errors are results, not crashes.** A missing record, a rejected key, a rate limit or a bad filter comes back as an error result with a plain explanation the model can relay. Paystack's raw messages, URLs and keys are never passed on.

## Ask it

Questions an owner might ask, and the tools Claude reaches for:

| Ask | Tools |
| --- | --- |
| "How much did we take this month, and how much is still waiting to be paid out?" | `transaction_totals` |
| "Did Ama Mensah's payment yesterday go through?" | `list_transactions` (by `customer`, `from`/`to`) |
| "Find the transaction with reference akt-mj3k2c1x-9f2c4e7a." | `find_transaction` |
| "Which payments failed this week?" | `list_transactions` (`status: failed`) |
| "Is there a payment of exactly GHS 250.50 today?" | `list_transactions` (`amount: 250.5`) |
| "How much does Paystack hold for us right now?" | `get_balance` |
| "When was our last payout, and what were the fees?" | `list_settlements` |
| "Who are our newest customers?" | `list_customers` |

A tool answers with JSON the model reads (and quotes the `formatted` amounts from). `transaction_totals` for a month, for example:

```json
{
  "mode": "test",
  "transactionCount": 3,
  "volume": [{ "minor": 75050, "currency": "GHS", "formatted": "GHS 750.50" }],
  "pendingPayout": [{ "minor": 25000, "currency": "GHS", "formatted": "GHS 250.00" }]
}
```

Asking it to refund, charge or create anything gets a plain "this server can only read" from the model: there is no such tool to call.

## Troubleshooting

- **The tools do not show up in Claude Desktop.** Quit the app fully (not just the window) and reopen it. Then read the server's log: on macOS `~/Library/Logs/Claude/mcp-server-paystack.log`, on Windows `%APPDATA%\Claude\logs\mcp-server-paystack.log`. Configuration problems are listed there, one per line.
- **"PAYSTACK_SECRET_KEY is required" or "is not a Paystack secret key".** The `env` block is missing, misspelt, or holds the public key (`pk_…`). Copy the *secret* key.
- **"is a live key".** Live keys are refused unless you add `"PAYSTACK_ALLOW_LIVE": "true"`. Use the test key while trying things out.
- **`npx` is not found** (often on Windows, or with Node installed through a version manager). Use the full path to `npx` as `command`, or on Windows `"command": "cmd"` with `"args": ["/c", "npx", "-y", "@zonyra-hubert/paystack-mcp"]`.
- **"Paystack rejected the secret key".** The key was revoked or rotated, or belongs to another account; copy a fresh one from the dashboard.
- **Check the install on its own** with `npx -y @zonyra-hubert/paystack-mcp --help`, which needs no key and starts nothing.

## Use it as a library

```ts
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createPaystackMcpServer, createPaystackReadClient, loadConfig } from "@zonyra-hubert/paystack-mcp";

const config = loadConfig(process.env);
const server = createPaystackMcpServer({ client: createPaystackReadClient(config), mode: config.mode });
await server.connect(new StdioServerTransport());
```

## Drive it from code

[examples/totals.ts](./examples/totals.ts) is a complete MCP client: it starts the built server over stdio, lists the tools and asks for this month's totals. Node 22.18+ runs it directly:

```bash
pnpm --filter @zonyra-hubert/paystack-mcp build
PAYSTACK_SECRET_KEY=sk_test_… node packages/mcp/examples/totals.ts
```

## Develop

From a checkout of the Akonta repo:

```bash
pnpm --filter @zonyra-hubert/paystack-mcp build
PAYSTACK_SECRET_KEY=sk_test_… node packages/mcp/dist/cli.js
pnpm --filter @zonyra-hubert/paystack-mcp test       # unit tests, plus every tool through an in-memory MCP client
pnpm --filter @zonyra-hubert/paystack-mcp typecheck
```

Tests never call Paystack: the client takes an injected `fetch`. They also check the example configs, that this README lists every tool, and what `npm publish` would upload. Releases: [PUBLISHING.md](./PUBLISHING.md); changes: [CHANGELOG.md](./CHANGELOG.md).
