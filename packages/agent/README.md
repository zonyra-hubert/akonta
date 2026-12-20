# @akonta/agent

The Akonta finance agent: the tools it calls to answer questions about a business's books, and the loop that runs Claude over them. Every tool is read-only, scoped to one business, and validated with Zod on the way in and on the way out.

## Tools

| Tool | Answers | Arguments |
| --- | --- | --- |
| `get_revenue` | "How much did I make last week?" | `period` (`today`, `yesterday`, `this_week`, `last_week`, `this_month`, `last_month`, `this_year`, `last_7_days`, `last_30_days`, `custom`), `from` / `to` with `custom` |
| `list_unpaid_invoices` | "Who still owes me?", "What is overdue?" | `customer`, `overdue_only`, `limit` (1-25, default 10) |
| `find_payment` | "Has Kofi paid?", "Find payment AKN-1A2B3C" | `reference`, `payer`, `amount_ghs`, `status`, `period` / `from` / `to`, `limit` (1-20, default 5) |

The exact definitions the model sees are pinned in [`src/__snapshots__/tool-definitions.json`](./src/__snapshots__/tool-definitions.json).

## Usage

```ts
import { getPrisma } from "@akonta/db";
import { PrismaAgentDataSource, createToolbox } from "@akonta/agent";

const toolbox = createToolbox(undefined, { onError: (error, tool) => console.error(tool, error) });

// Hand these to the Claude Messages API as `tools`.
toolbox.definitions;

// Run whatever tool_use block the model sends back.
const result = await toolbox.run("get_revenue", { period: "this_week" }, {
  businessId: session.businessId, // from the session, never from the model
  now: new Date(),
  data: new PrismaAgentDataSource(getPrisma()),
});
// { ok: true, tool: "get_revenue", output: { period: "this_week", first_day: "2026-12-14",
//   last_day: "2026-12-18", as_of: "...", revenue: { pesewas: 33000, formatted: "GHS 330.00" } } }
```

`run` never throws. A failure is a result the model can read:

| `error.code` | When | What the model sees |
| --- | --- | --- |
| `UNKNOWN_TOOL` | No tool by that name | The name it asked for |
| `INVALID_INPUT` | Arguments fail the schema, or the ledger refuses them | Each field and its problem, so it can retry |
| `INVALID_OUTPUT` | The tool broke its own output schema (a bug) | "The books could not be read just now... do not guess" |
| `TOOL_FAILED` | Anything else, e.g. the database is down | The same message; the real error goes to `onError` |

## Design

- **One schema, two jobs.** Each tool's Zod input schema validates the model's arguments and is turned into the JSON Schema the model is shown (`toClaudeTool`), so the description can never drift from the validation. Schemas are strict: an extra field, like a business id, is refused.
- **The business comes from the server.** `ToolContext` carries the business id from the session and a fixed `now`. No tool has an argument for choosing the business, and a test fails if one ever does.
- **The model names periods, the server does dates.** `resolvePeriod` turns `last_week` into a half-open range. Ghana keeps GMT all year, so a Ghanaian day is exactly a UTC day. Weeks start on Monday, and periods that include today stop at `now`.
- **Money is exact in both directions.** `amount_ghs` is converted to integer pesewas with no float drift and no fractions of a pesewa. Every amount in a result is `{ pesewas, formatted }`, so the model quotes `"GHS 330.00"` instead of dividing by 100, and the output schema rejects a result whose text disagrees with its figure.
- **Outputs are checked before the model sees them.** A tool that returns something malformed has its output withheld, so a bug cannot put a wrong number in front of the model. That matters for the day 13 guardrail, which only lets numbers through that came from a tool result.
- **Totals cover every match.** `list_unpaid_invoices` and `find_payment` return a page plus the full count (and amount owed), so a short list never makes the agent understate what is owed.
- **Revenue comes from the ledger.** `get_revenue` uses `@akonta/ledger`'s revenue report, the same one the dashboard uses, so the agent and the dashboard always agree.
- **Read-only by construction.** Tools only reach the books through `AgentDataSource`, which has no write methods.

## The agent loop

```ts
import Anthropic from "@anthropic-ai/sdk";
import { buildSystemPrompt, createAnthropicModel, createToolbox, runAgent } from "@akonta/agent";

const now = new Date();
const result = await runAgent({
  model: createAnthropicModel({ messages: new Anthropic().messages, model: "claude-sonnet-4-5" }),
  toolbox: createToolbox(),
  context: { businessId, now, data },
  system: buildSystemPrompt({ now, businessName: "Ama's Kitchen" }),
  messages: [{ role: "user", content: "Who still owes me?" }],
  limits: { maxSteps: 6, timeoutMs: 45_000 },
  signal, // e.g. aborted when the HTTP client disconnects
  onEvent: (event) => stream.write(event), // optional: progress while the run goes on
});
// { answer, stopReason: "answered" | "max_steps" | "max_tokens" | "refused", steps, toolCalls, usage, transcript }
```

Each step sends the conversation to the model; if it asks for tools, they run (in parallel, all read-only) and their results go back as `tool_result` blocks, and the loop goes round again. It ends when the model stops asking for tools, or after `maxSteps` model calls.

| Limit | Default | When it runs out |
| --- | --- | --- |
| `maxSteps` | 6 | Returns `stopReason: "max_steps"` with whatever text the model last wrote |
| `timeoutMs` | 45 s | Throws `AgentTimeoutError` (scope `run`); the call in flight is cancelled |
| `modelTimeoutMs` | 30 s | Throws `AgentTimeoutError` (scope `model`) and aborts the HTTP request |
| `toolTimeoutMs` | 5 s | The tool's result becomes a `TOOL_TIMEOUT` error the model must explain; the run goes on |
| `maxTokens` | 1024 | Returns `stopReason: "max_tokens"` |

`onEvent` hears `tool_call_started` (id, name, input) when a tool begins and `tool_call_finished` (the full `AgentToolCall`) when it returns, which is how the API streams tool cards to the chat. Every tool in a turn is announced before any finishes. The listener is called synchronously and anything it throws is ignored: progress is a side channel and must never cost the owner the answer.

Per-call timeouts are capped by what is left of the run's. Everything is driven by `AbortSignal`s: `withTimeout` settles on time even if a client ignores its signal, and a caller aborting ends the run with `AgentAbortedError`.

- **The model is a port.** The loop talks to `ModelClient`, a single `createMessage` call shaped like the Messages API. `createAnthropicModel` adapts the SDK and turns its errors into `ModelError` (`RATE_LIMITED`, `UNAVAILABLE`, `MISCONFIGURED`, `REJECTED`) so callers map failures without knowing the SDK; tests drive the loop with a scripted model.
- **Failures are data where the model can act on them.** A bad argument, unknown tool or slow tool goes back as an `is_error` result. An outage or a timeout of the run itself is thrown, because the model cannot fix it.
- **The transcript is kept.** Every tool call, its input and its validated result are returned, ready for the day 13 guardrail to check each number in the answer against.

## Tests

```bash
pnpm --filter @akonta/agent test
pnpm --filter @akonta/agent test -u   # accept an intended change to the tool definitions
```

One fixture of books (`src/testing/fixture.ts`) is checked by a shared contract suite against both the in-memory data source the tool tests use and `PrismaAgentDataSource`. The fixture's second business shares a customer name and a payment reference with the first, so a query that forgets its business filter fails. The PostgreSQL run is skipped unless `TEST_DATABASE_URL` points at a throwaway database.
