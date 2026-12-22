# @akonta/agent

The Akonta finance agent: the tools it calls to answer questions about a business's books, and the loop that runs Claude over them. Every tool is scoped to one business and validated with Zod on the way in and on the way out. Read tools only read; write tools only propose a change for the owner to approve.

## Tools

| Tool | Answers | Arguments |
| --- | --- | --- |
| `get_revenue` | "How much did I make last week?" | `period` (`today`, `yesterday`, `this_week`, `last_week`, `this_month`, `last_month`, `this_year`, `last_7_days`, `last_30_days`, `custom`), `from` / `to` with `custom` |
| `list_unpaid_invoices` | "Who still owes me?", "What is overdue?" | `customer`, `overdue_only`, `limit` (1-25, default 10) |
| `find_payment` | "Has Kofi paid?", "Find payment AKN-1A2B3C" | `reference`, `payer`, `amount_ghs`, `status`, `period` / `from` / `to`, `limit` (1-20, default 5) |
| `create_invoice` | "Invoice Kofi 250 cedis, due in a week" (proposes) | `customer`, `amount_ghs` (at least 0.10), `description`, `due_in_days` (0-365) or `due_date` |
| `send_reminder` | "Remind Ama about INV-0001" (proposes) | `invoice_number` |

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
| `ACTION_NOT_POSSIBLE` | A write tool cannot propose this as asked | What to tell or ask the owner, e.g. which customer they mean |

## Design

- **One schema, two jobs.** Each tool's Zod input schema validates the model's arguments and is turned into the JSON Schema the model is shown (`toClaudeTool`), so the description can never drift from the validation. Schemas are strict: an extra field, like a business id, is refused.
- **The business comes from the server.** `ToolContext` carries the business id from the session and a fixed `now`. No tool has an argument for choosing the business, and a test fails if one ever does.
- **The model names periods, the server does dates.** `resolvePeriod` turns `last_week` into a half-open range. Ghana keeps GMT all year, so a Ghanaian day is exactly a UTC day. Weeks start on Monday, and periods that include today stop at `now`.
- **Money is exact in both directions.** `amount_ghs` is converted to integer pesewas with no float drift and no fractions of a pesewa. Every amount in a result is `{ pesewas, formatted }`, so the model quotes `"GHS 330.00"` instead of dividing by 100, and the output schema rejects a result whose text disagrees with its figure.
- **Outputs are checked before the model sees them.** A tool that returns something malformed has its output withheld, so a bug cannot put a wrong number in front of the model. The guardrail below relies on it: whatever a tool returned, an answer may state.
- **Totals cover every match.** `list_unpaid_invoices` and `find_payment` return a page plus the full count (and amount owed), so a short list never makes the agent understate what is owed.
- **Revenue comes from the ledger.** `get_revenue` uses `@akonta/ledger`'s revenue report, the same one the dashboard uses, so the agent and the dashboard always agree.
- **Read-only by construction.** Tools only reach the books through `AgentDataSource`, which has no write methods. Write tools additionally get `ActionProposals`, which stores a request for approval and nothing else.

## Proposing changes

`create_invoice` and `send_reminder` are in `WRITE_TOOLS`; `createToolbox(ALL_TOOLS)` offers them, the default toolbox does not. They need `context.proposals` and refuse without it.

```ts
const toolbox = createToolbox(ALL_TOOLS);
const context = { businessId, now, data, proposals }; // proposals: ActionProposals, e.g. the API's agent_actions store
const system = buildSystemPrompt({ now, businessName, canProposeChanges: true });
```

A write tool turns what the owner said into exact params, stores them as a proposal and returns `{ status: "awaiting_approval", action_id, summary, expires_at, note, ... }`. The note tells the model nothing has changed yet; the prompt tells it to say the change is ready to approve, never that it is done.

- **Ids and pesewas, never names.** "Kofi" is resolved to one customer id when the proposal is made, so what the owner approves is exactly what happens. A name that fits several customers comes back as `ACTION_NOT_POSSIBLE` with the candidates, for the model to ask which.
- **Refusals are explanations.** No such customer, an invoice already paid, a customer without an email: each is an `ACTION_NOT_POSSIBLE` error whose message is written for the model to pass on.
- **Dates on the server.** "Due in a week" is `due_in_days: 7`; the server works out the date and refuses one in the past or more than a year away.
- **Validated twice.** `parseActionProposal` checks the params for the kind and the summary before a proposal is stored, and the API checks them again before carrying it out.
- **The guardrail still applies.** A proposal's amount, due date and expiry are tool output, so the answer may quote them; a due date the model adds is caught like any made-up figure.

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
// { answer, stopReason: "answered" | "max_steps" | "max_tokens" | "refused" | "ungrounded",
//   steps, toolCalls, unsupportedFigures, corrections, usage, transcript }
```

Each step sends the conversation to the model; if it asks for tools, they run (in parallel: reads and proposals are independent) and their results go back as `tool_result` blocks, and the loop goes round again. It ends when the model stops asking for tools, or after `maxSteps` model calls.

| Limit | Default | When it runs out |
| --- | --- | --- |
| `maxSteps` | 6 | Returns `stopReason: "max_steps"` with whatever text the model last wrote |
| `timeoutMs` | 45 s | Throws `AgentTimeoutError` (scope `run`); the call in flight is cancelled |
| `modelTimeoutMs` | 30 s | Throws `AgentTimeoutError` (scope `model`) and aborts the HTTP request |
| `toolTimeoutMs` | 5 s | The tool's result becomes a `TOOL_TIMEOUT` error the model must explain; the run goes on |
| `maxTokens` | 1024 | Returns `stopReason: "max_tokens"` |
| `maxCorrections` | 1 | Returns `stopReason: "ungrounded"` with an empty answer (see the guardrail) |

`onEvent` hears `tool_call_started` (id, name, input) when a tool begins and `tool_call_finished` (the full `AgentToolCall`) when it returns, which is how the API streams tool cards to the chat. Every tool in a turn is announced before any finishes. The listener is called synchronously and anything it throws is ignored: progress is a side channel and must never cost the owner the answer.

Per-call timeouts are capped by what is left of the run's. Everything is driven by `AbortSignal`s: `withTimeout` settles on time even if a client ignores its signal, and a caller aborting ends the run with `AgentAbortedError`.

- **The model is a port.** The loop talks to `ModelClient`, a single `createMessage` call shaped like the Messages API. `createAnthropicModel` adapts the SDK and turns its errors into `ModelError` (`RATE_LIMITED`, `UNAVAILABLE`, `MISCONFIGURED`, `REJECTED`) so callers map failures without knowing the SDK; tests drive the loop with a scripted model.
- **Failures are data where the model can act on them.** A bad argument, unknown tool or slow tool goes back as an `is_error` result. An outage or a timeout of the run itself is thrown, because the model cannot fix it.
- **The transcript is kept.** Every tool call, its input and its validated result are returned, which is what the guardrail checks each figure in the answer against.

## The guardrail

Every figure in an answer must come from a tool result of the same run. `runAgent` checks each finished answer itself (`checkAnswer`), and there is no option to skip it.

```
answer ── normalizeText ── blank quoted names ── extractFigures ─┐
                                                                 ├─ every figure supported? ── yes ── answered
tool results ── collectEvidence (amounts, counts, days, times) ──┘            │ no
                                                                              ├─ correction left: back to the model
                                                                              └─ otherwise: ungrounded, answer withheld
```

| The answer says | Tools returned | Verdict |
| --- | --- | --- |
| "1,250 cedis" | `GHS 1,250.00` | Passes: values are compared, not wording |
| "three invoices" | `total_count: 3` | Passes: number words are read as digits |
| "GHS 3.00" | `total_count: 3` | Withheld: a count never vouches for money |
| "about GHS 300" | `GHS 330.00` | Withheld: no rounding |
| "GHS 700.00 between them" | `GHS 500.00`, `GHS 200.00` | Withheld, though right: no arithmetic, because the check could not tell when it is wrong |
| "up 12%" | two amounts | Withheld: no tool returns percentages |
| "I found no payment of GHS 500.00" | an empty list | Passes only if the owner asked about 500 |
| "Yes, Kofi paid GHS 500.00" | an empty list | Withheld: a leading question is not evidence |

- **What counts as evidence.** Validated output of successful calls, today's date, and names the server put in the prompt. Not the arguments of a call (the model wrote those) and not earlier turns (the client sent those, and could have forged them).
- **Names keep their digits to themselves.** `INV-0001` or "Shop 24" may be quoted whole, but the 24 vouches for nothing. Text that is only a figure, like an invoice described as "GHS 9,999", may not be quoted at all.
- **Unreadable means unsupported.** A figure in a form the reader does not know is reported, not skipped, so gaps in it cost a correction rather than a wrong number.
- **One correction.** Most failures are a sum or a rounding the model can drop. It is told which figures failed and may call tools again; `maxSteps` and the run's deadline still apply.

It checks figures, not meaning. A real figure given the wrong label ("Kofi owes" for what Ama owes) and a false claim without a figure ("nobody owes you") both pass. Measuring those is the job of the evals.

## Tests

```bash
pnpm --filter @akonta/agent test
pnpm --filter @akonta/agent test -u   # accept an intended change to the tool definitions
```

One fixture of books (`src/testing/fixture.ts`) is checked by a shared contract suite against both the in-memory data source the tool tests use and `PrismaAgentDataSource`. The fixture's second business shares a customer name and a payment reference with the first, so a query that forgets its business filter fails. The PostgreSQL run is skipped unless `TEST_DATABASE_URL` points at a throwaway database.
