# Akonta

**An open-source AI bookkeeper for small businesses in Ghana.**

[![CI](https://github.com/zonyra-hubert/akonta/actions/workflows/ci.yml/badge.svg)](https://github.com/zonyra-hubert/akonta/actions/workflows/ci.yml)

A trader connects Paystack and every payment lands in a double-entry ledger that always balances. The owner asks plain questions ("How much did I make this week?", "Who still owes me?") and an AI agent answers by calling tools over the ledger. It never guesses a number.

> Status: in active development, built in public over 30 days. See [PROGRESS.md](./PROGRESS.md).

## What it will include

- **Merchant dashboard**: Next.js App Router, Server Components, streaming chat UI
- **Payments backend**: Paystack webhooks with signature checks and idempotency, so a retried event never posts twice
- **Double-entry ledger**: PostgreSQL + Prisma, amounts stored as integer pesewas
- **AI agent**: Claude tool use over the ledger, with human approval for any write action
- **`paystack-mcp`**: a standalone MCP server published to npm as `@zonyra-hubert/paystack-mcp`
- **Eval suite (Python)**: scored questions that measure answer accuracy and hallucination rate

## Repository layout

```
apps/
  web/        Next.js dashboard (port 3000)
  api/        Express API (port 4000)
packages/
  db/         Prisma schema + client
  ledger/     double-entry ledger service (balanced, idempotent posting)
  agent/      the finance agent: Zod-typed read-only tools and the Claude tool-use loop
  paystack/   typed Paystack API client and webhook signature/event helpers
  service-auth/ short-lived tokens the web app uses to call the API for a user
  eval-runner/ runs the real agent over seeded books for the eval suite
  mcp/        paystack-mcp: standalone MCP server with read-only Paystack tools
  secret-scan/ pnpm secrets:scan: fails on credentials or .env files tracked by git
  tsconfig/   shared TypeScript configs
evals/        Python eval suite: questions with known answers, scored pass/fail
e2e/          Playwright browser journey, with local Paystack and Claude stand-ins
docker/       Postgres init script, stack smoke test and checks for compose.yaml and the Dockerfile
docs/         security: the OWASP Top 10 checklist
.github/      CI workflow, shared setup action, Dependabot
```

## Getting started

Requirements: Node 22+, pnpm, PostgreSQL 16 and Redis 7 (for the job queue). Docker can provide the last two (below).

```bash
pnpm install
cp .env.example .env      # set DATABASE_URL, AUTH_SECRET and PAYSTACK_KEY_ENCRYPTION_KEY
docker compose up -d      # optional: PostgreSQL and Redis on localhost, matching .env.example
pnpm db:migrate           # create the tables
pnpm dev                  # web on :3000, API on :4000
pnpm dev:worker           # in a second terminal: posts Paystack payments to the ledger and reconciles settlements
```

Redis is expected at `redis://localhost:6379` unless `REDIS_URL` says otherwise.

`AUTH_SECRET` signs session cookies and the web-to-API service tokens; `PAYSTACK_KEY_ENCRYPTION_KEY` encrypts each business's Paystack secret key at rest. Generate each with `openssl rand -base64 32` and paste them into `.env`. Every app reads the single `.env` at the repo root, and the API refuses to start without them.

- Web: http://localhost:3000 (create an account at `/sign-up`, then set up your business)
- API health check: http://localhost:4000/health (reports `database: "up"` once Postgres is reachable)

### Running with Docker

[`compose.yaml`](./compose.yaml) has two modes:

```bash
docker compose up -d                       # PostgreSQL 16 and Redis 7 only, for pnpm dev on the host
docker compose --profile app up --build    # the whole stack in containers
docker compose --profile app down          # stop it (add --volumes to wipe the data)
docker/smoke.sh                            # check a running stack
```

- **Just the services.** PostgreSQL and Redis listen on `localhost:5432` and `localhost:6379` (loopback only) with the credentials `.env.example` already uses, so `pnpm dev` works against them unchanged. The first start also creates `akonta_test` and `akonta_e2e`, so `TEST_DATABASE_URL` and `pnpm e2e` work with their defaults. Data lives in named volumes and survives restarts.
- **The whole stack.** The `app` profile adds four containers built from the [`Dockerfile`](./Dockerfile): `migrate` applies pending migrations and exits, then `api` (port 4000) and `worker` start, and `web` (port 3000) once the API is healthy. Open http://localhost:3000 as usual. Stop any `pnpm dev` first, or move the ports.
- **Secrets stay in `.env`.** Compose reads `AUTH_SECRET`, `PAYSTACK_KEY_ENCRYPTION_KEY` and the optional settings (`ANTHROPIC_API_KEY`, `API_PUBLIC_URL`, the agent and reconciliation limits) from the repo-root `.env` and passes each container only what it needs; nothing secret is baked into an image. The database and Redis URLs always point at the compose services.
- **Ports are configurable.** Set `POSTGRES_PORT`, `REDIS_PORT`, `API_PORT` or `WEB_PORT` in `.env` when something else uses the defaults.

The images share one multi-stage build: dependencies are fetched from the lockfile once, the API image holds only its production dependencies (via `pnpm deploy`), the web image is Next.js's standalone server (`NEXT_OUTPUT=standalone`), and every runtime image runs as the unprivileged `node` user. Webhooks still need a tunnel to `localhost:4000`, as below.

### Connecting Paystack (test mode)

1. Create a free account at [paystack.com](https://paystack.com) and stay in **Test mode**.
2. Copy the test secret key (`sk_test_…`) from **Settings → API Keys & Webhooks**.
3. Paste it into the Paystack card on the dashboard. Akonta checks it with Paystack, then stores it encrypted; only its last four characters are ever shown again. Live keys are refused for now.
4. Use **Try a test payment** to open a Paystack checkout and pay with one of Paystack's [test cards](https://paystack.com/docs/payments/test-payments). Paystack sends you back to the dashboard and the payment is stored as pending.

### Receiving Paystack webhooks

Paystack confirms payments by posting signed events to a URL you give it. Each business has its own: the dashboard's Paystack card shows it once you connect, and it looks like `$API_PUBLIC_URL/webhooks/paystack/<businessId>`.

1. Paystack must be able to reach the API, so in development run a tunnel to it, for example `cloudflared tunnel --url http://localhost:4000` (or `ngrok http 4000`).
2. Set `API_PUBLIC_URL` in `.env` to the tunnel's `https://…` origin and restart `pnpm dev`.
3. Copy the webhook URL from the dashboard into **Settings → API Keys & Webhooks → Test Webhook URL** in Paystack, then make a test payment.

What the endpoint does with each delivery:

- **Verifies before it reads.** The `x-paystack-signature` header must be the HMAC-SHA512 of the exact request bytes under that business's secret key (unsealed only for the check). Anything else is a `401` and is never parsed.
- **Stores, queues, then acknowledges.** A verified event is written to `paystack_events` exactly as received (raw body plus JSONB) with status `RECEIVED`, its id is put on a BullMQ queue, and Paystack gets a `200`. Nothing is posted to the ledger in the request; the worker does that (below).
- **Collapses retries.** Paystack resends until it sees a `200`. Each event gets an idempotency key (`<event>:id:<transaction id>`) that is unique per business in Postgres, so a retry, even one racing the original, only bumps `delivery_count` and is answered `200 { duplicate: true }`.
- **Never crosses tenants.** An event whose metadata names a different business is refused (`422`), and so are malformed bodies (`400`). If storage or the queue fails the endpoint returns `500`, so Paystack tries again later.

### From payment to ledger: the posting worker

`pnpm dev:worker` (or `pnpm --filter @akonta/api start:worker` after a build) runs a separate process that takes queued events and books each `charge.success` as one balanced journal entry:

| Account | Debit | Credit |
| --- | --- | --- |
| 1010 Paystack balance | amount - fee | |
| 6100 Payment processing fees | fee (omitted when 0) | |
| 4000 Sales revenue | | amount |

The payment is marked `SUCCESS` and linked to its entry, its invoice (if it has one) is credited, and the event becomes `PROCESSED`. Payments that did not start in Akonta (a Paystack payment page, say) are created on the way.

- **Exactly once in the books.** The entry is posted under the idempotency key `paystack:charge.success:<reference>`, then the payment and event are updated in one transaction. A job that runs twice, crashes halfway or races another worker gets the same entry back instead of a second one.
- **Wrong numbers are parked, not booked.** A charge whose amount or currency differs from the payment Akonta started, a non-GHS charge, a fee that swallows the payment or a body that does not parse is marked `FAILED` with a `failure_reason` straight away; retrying would not fix it. Other event types are marked `IGNORED`.
- **Outages are retried.** Anything else (database down, a timeout) is retried with exponential backoff for about ten minutes, then marked `FAILED` with the last error.
- **Postgres is the source of truth.** Jobs carry only the event id. Every minute the worker re-queues events still `RECEIVED` after a minute, so a job lost to a Redis restart or an enqueue timeout is picked up again.

To try it without Paystack, sign a body yourself:

```bash
BODY='{"event":"charge.success","data":{"id":1,"reference":"akt-local-test","amount":2500}}'
SIG=$(printf '%s' "$BODY" | openssl dgst -sha512 -hmac "$PAYSTACK_TEST_SECRET_KEY" | awk '{print $2}')
curl -X POST "http://localhost:4000/webhooks/paystack/<businessId>" \
  -H 'Content-Type: application/json' -H "x-paystack-signature: $SIG" --data-binary "$BODY"
```

### Reconciling Paystack settlements

Paystack keeps each payment's money for a day or so, then pays it out to the bank in a **settlement**. Every morning (06:00 Ghana time, `RECONCILIATION_CRON`) the worker compares the last 14 days of settlements (`RECONCILIATION_DAYS`) for every business with Paystack connected against the ledger, and flags what does not add up:

| Issue | Meaning |
| --- | --- |
| `missing_in_ledger` | Paystack settled a payment the books never recorded (e.g. a webhook that never arrived) |
| `amount_mismatch` | The books record a different amount than Paystack settled |
| `fee_mismatch` | The books record a different Paystack fee than Paystack charged |
| `settlement_total_mismatch` | A payout does not equal its payments less their fees |
| `not_settled` | A payment in the books, older than three days, that no settlement includes |

- **Against the journal, not the payments table.** Each payment's booking is read from the lines of its journal entry (found by its idempotency key): the gross credited to sales revenue, the fee debited to processing fees. A payment row that says `SUCCESS` but was never posted still shows up as missing.
- **Exact pesewas, every page.** No tolerance; every page of settlements and of each settlement's transactions is read, and a list too long to read in full fails the run instead of comparing part of it.
- **Every run is kept.** `reconciliation_runs` records each run with its counts, or `FAILED` with a reason the owner can act on ("Reconnect Paystack"); `reconciliation_issues` holds what it flagged. Outages are retried; a disconnected or revoked key is not.
- **One at a time.** The worker runs one reconciliation at a time, and a business already queued is not queued twice, so asking for a run (`POST /v1/reconciliation/runs`) while one is pending is harmless.

It needs `PAYSTACK_KEY_ENCRYPTION_KEY` in the worker's environment too (the shared `.env` covers it), since it calls Paystack with each business's stored key; without it the worker only posts payments.

### The dashboard

`/dashboard` opens with revenue today, this week and this month, then the eight latest payments with their status.

- **Revenue comes from the ledger**, not the payments table: credits less debits on every revenue account, so it is gross of Paystack fees, net of refunds and always agrees with the books. A payment shows as `Pending` in the list straight away, and counts as revenue once the worker has posted it, so `pnpm dev:worker` must be running.
- **Comparisons are like for like.** At 2pm, today is compared with yesterday up to 2pm, and likewise for the week (from Monday) and the month. Days are Ghana days (GMT, no daylight saving) wherever the server runs.
- **Sections load independently.** Each is a Server Component that queries Postgres directly and streams in when it is ready.

### Customers and invoices

Add customers at `/dashboard/customers`, then bill them from `/dashboard/invoices`. An invoice's page creates its Paystack payment link, ready to copy into WhatsApp or an email, and the invoice turns `Paid` by itself when the webhook confirms the money (so the webhook URL must be set up and `pnpm dev:worker` running).

- **Numbers are gapless.** `INV-0001`, `INV-0002`… are taken in the transaction that stores the invoice, so concurrent invoices queue for the next number and a failed one gives its number back.
- **One unpaid link per invoice.** Asking again returns the same Paystack checkout. If two requests race, both may open one, but only the first stored is ever shown, so a customer cannot be sent two links and pay twice.
- **Credited exactly once.** The worker adds a payment to its invoice in the same transaction that moves the payment to `SUCCESS`, and only on that first move. Retries and duplicate events change nothing.
- **Cash basis.** Issuing an invoice posts nothing to the ledger; revenue is booked when the customer pays. An unpaid invoice is money to chase, not income, and booking both would count the sale twice.
- **Overdue is computed**, not stored: an unpaid invoice is overdue from the day after its due date, in Ghana time.
- Paystack needs an email for every payer. If a customer has none on file, the invoice page asks for one. After paying, customers land on the public `/payment-complete` page on `WEB_ORIGIN`.

### Asking the agent

Set `ANTHROPIC_API_KEY` in `.env` and restart the API; without it everything else runs and `POST /v1/chat` answers `503 CHAT_UNAVAILABLE`. Send the conversation as plain text, ending with the owner's question:

```json
{ "messages": [{ "role": "user", "content": "How much did I make this week?" }] }
```

The answer comes back with every tool the agent called and what it returned, so a client can show its working:

```json
{ "answer": "You made GHS 330.00 this week.", "stopReason": "answered", "steps": 2,
  "toolCalls": [{ "name": "get_revenue", "input": { "period": "this_week" }, "ok": true, "output": { "...": "..." } }],
  "usage": { "inputTokens": 1830, "outputTokens": 64 } }
```

- **Bounded.** Each answer gets at most `AGENT_MAX_STEPS` model calls (default 6) and `AGENT_TIMEOUT_MS` (default 45 s); one model call gets 30 s and one tool 5 s. A slow tool becomes an error the model must own up to; a slow run answers `504 CHAT_TIMEOUT`. Closing the request cancels the run.
- **Text in, tools rebuilt.** Clients send text only; tool calls are re-run on the server every time, so no one can hand the agent a made-up tool result. The business comes from the session, never from the conversation.
- **No made-up figures.** Before an answer is sent, every amount, count, date and time in it is matched against what the tools returned for that question. If one does not match, the agent gets one chance to correct itself; after that the owner reads "I could not match every figure in my answer to your books, so I won't guess" (`stopReason: "ungrounded"`). Sums and percentages the model worked out itself count as made up. See [the guardrail](./packages/agent/README.md#the-guardrail) for what it catches and what it cannot.
- **No half answers.** If the agent runs out of steps or is cut off mid-reply, the owner gets a fixed "try a simpler question" instead of a partial figure.

Signed-in owners chat on the dashboard's **Ask** page (`/dashboard/chat`). It uses the Vercel AI SDK's `useChat`, talking to the web app's own `POST /api/chat`, which relays `POST /v1/chat/stream` from the API:

```
browser (useChat) --SSE UI chunks--> /api/chat (Next.js, session) --NDJSON events--> /v1/chat/stream (agent)
```

The stream sends a `tool-call` line as each tool starts and a `tool-result` line when it returns, then one `answer` (same shape as `POST /v1/chat`) or `error` line. Each tool shows up as a card ("Checked your revenue this week · GHS 330.00") while the agent works; the answer appears once it is final, because the API swaps unfinished replies for a fixed explanation. Refusals before the stream starts (chat not set up, rate limited) come back as sentences the chat shows as the error, and closing the page cancels the run.

### Letting the agent make changes

The agent can also prepare two changes: **a new invoice** to an existing customer ("Invoice Kofi 250 cedis for kente, due in a week") and **an email reminder** about an unpaid invoice ("Remind Ama about INV-0001"). It never makes them itself:

```
owner asks ──> agent calls create_invoice / send_reminder ──> proposal stored (agent_actions, PENDING, 15 min)
                                                                         │
                       approval card in chat <── tool result with action_id
                                │
                  Approve ──> POST /v1/actions/:id/approve ──> claimed PENDING → APPROVED in one UPDATE
                                                                         │
                                                     invoice issued / reminder sent ──> EXECUTED or FAILED
```

- **Proposals, not writes.** The write tools resolve the customer or invoice (asking the owner when a name fits several customers), store a proposal with a one-line summary, and tell the model nothing has changed yet. Only the owner's approval, through a separate endpoint the agent cannot reach, carries it out.
- **At most once.** Approving is a conditional update from `PENDING`; of any number of taps, retries or tabs, exactly one request wins and acts. The rest get `409 ACTION_ALREADY_DECIDED` with what happened.
- **Checked again when approved.** Stored params are re-validated, and a reminder for an invoice paid in the meantime is not sent. Proposals expire after 15 minutes (`410 ACTION_EXPIRED`).
- **Reminders are logged until email is set up.** Delivery goes through a `ReminderSender` port; the API ships with one that logs each reminder (with the customer's address masked). Plug in an email provider's sender in `apps/api/src/index.ts` to deliver them. With Paystack connected, a reminder includes the invoice's payment link.

The web app never sends a session cookie or key to the API from the browser. Its server mints a one-minute token for the signed-in user (see [packages/service-auth](./packages/service-auth/src/service-token.ts)), and the API exposes:

| Method | Path | What it does |
| --- | --- | --- |
| `GET` | `/v1/paystack/connection` | The business's connection (mode, last four of the key, webhook URL), or `null` |
| `PUT` | `/v1/paystack/connection` | Verify `{ secretKey, publicKey? }` with Paystack and store it sealed |
| `DELETE` | `/v1/paystack/connection` | Forget the keys |
| `POST` | `/v1/payments/initialize` | Start a checkout for `{ amountPesewas, email }`; returns `201 { payment }` with the checkout URL |
| `POST` | `/v1/customers` | Add a customer `{ name, email?, phone? }`; returns `201 { customer }` |
| `POST` | `/v1/invoices` | Issue an invoice `{ customerId, amountPesewas, description?, dueDate? }`; returns `201 { invoice }` |
| `POST` | `/v1/invoices/:invoiceId/payment-link` | The invoice's one unpaid Paystack link, created on first use; `{ email? }` overrides the customer's |
| `POST` | `/v1/chat` | Answer `{ messages: [{ role, content }] }` about the caller's business; returns `{ answer, stopReason, toolCalls, steps, usage }` |
| `POST` | `/v1/chat/stream` | Same body; streams NDJSON `tool-call` / `tool-result` events while the agent works, then `answer` or `error` |
| `POST` | `/v1/actions/:actionId/approve` | Carry out a change the agent proposed, at most once; returns `{ action }` `executed` or `failed` |
| `POST` | `/v1/actions/:actionId/decline` | Decline it; nothing is carried out |
| `GET` | `/v1/reconciliation` | The latest settlement reconciliation with every issue it flagged, or `null` |
| `POST` | `/v1/reconciliation/runs` | Ask the worker to reconcile now; `202 { queued: true }` |

`POST /webhooks/paystack/:businessId` sits outside `/v1`: Paystack calls it, so it is authenticated by signature rather than a service token.

Errors always look like `{ "error": { "code": "…", "message": "…" } }`. Every response carries an `X-Request-Id` (an id-shaped one sent by the caller is kept), which is also on every log line and Sentry event for that request.

Database commands (`db:generate`, `db:migrate`, `db:deploy`, `db:studio`) and the schema conventions are documented in [packages/db](./packages/db/README.md).

### Logs, errors and rate limits

The API and worker log JSON lines to stdout (pino): a level name, an ISO timestamp, the service, the request id and fields such as `businessId`, `status` and `durationMs`, so a log platform can search them without parsing prose. Each request gets one access line; authorization headers, cookies, Paystack signatures and keys are redacted wherever they appear, and query strings are left out. `LOG_LEVEL` sets the threshold; for a readable terminal, pipe through pino-pretty:

```bash
pnpm --filter @akonta/api dev | pnpm dlx pino-pretty
```

With `SENTRY_DSN` set, unexpected errors go to Sentry: unhandled 5xx errors, failed chat runs, agent tool and action failures, worker jobs that failed their last attempt (retries are only logged) and failed sweeps. Events are tagged with request, business and job ids only; request bodies, cookies, query strings, auth headers and IP addresses are never sent, because they carry owners' figures and payers' details.

Two limits are counted per minute in Redis, so they hold across every API instance:

| Limit | Default | Setting | Over it |
| --- | --- | --- | --- |
| Chat questions per business (`/v1/chat`, `/v1/chat/stream` together) | 20 | `CHAT_RATE_LIMIT` | `429 CHAT_RATE_LIMITED`, shown in the chat as is; no Claude call is made |
| Paystack deliveries per business webhook URL | 300 | `WEBHOOK_RATE_LIMIT` | `429 RATE_LIMITED`, before the body is read or the signature checked; Paystack retries later |

Counted responses carry `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset`, and a 429 adds `Retry-After`. If Redis cannot answer within 250 ms the request goes through and a warning is logged: a Redis blip should not take chat or payments down with it.

### Security

[SECURITY.md](./SECURITY.md) says how to report a vulnerability and how every secret is stored; [docs/security/owasp-checklist.md](./docs/security/owasp-checklist.md) maps each OWASP Top 10 risk to the code and tests that handle it, and names what is still open. In short:

- **Business isolation.** The business always comes from the session; every query is scoped by it, and another business's invoice, customer or proposal answers like one that does not exist. `apps/api/src/security/` holds one access-control table every `/v1` route must pass and a two-business suite over the real routes and PostgreSQL.
- **Headers.** The API answers with `default-src 'none'`, `no-store` and no framing; the web app sends a CSP, framing, referrer and permissions policies, and both send HSTS in production.
- **Production refuses weak settings.** With `NODE_ENV=production` the API will not start with an `AUTH_SECRET` under 32 characters or plain-http public URLs (localhost excepted).
- **No secrets in git.** `pnpm secrets:scan` checks every tracked file for Paystack, Anthropic, GitHub, npm, AWS and Slack credentials, private keys and `.env` files, printing only redacted previews:

```bash
pnpm secrets:scan
```

### paystack-mcp

`packages/mcp` is a standalone [MCP](https://modelcontextprotocol.io) server that lets Claude (or any MCP client) read a Paystack account directly: transactions, totals, customers, balances and settlements. It is read-only by construction (its HTTP layer can only send `GET`s), refuses live keys unless `PAYSTACK_ALLOW_LIVE=true`, and reports money as exact minor units plus quotable text.

It is published on npm as `@zonyra-hubert/paystack-mcp`, so Claude Desktop, Claude Code or any MCP client can run it with `npx -y @zonyra-hubert/paystack-mcp` and a test key in its `env`. From this repo:

```bash
pnpm --filter @zonyra-hubert/paystack-mcp build
PAYSTACK_SECRET_KEY=sk_test_… npx @modelcontextprotocol/inspector node packages/mcp/dist/cli.js
```

See [packages/mcp](./packages/mcp/README.md) for client setup (with [example configs](./packages/mcp/examples)), the tools and their conventions, and [PUBLISHING.md](./packages/mcp/PUBLISHING.md) for cutting a release.

## Tests

```bash
pnpm test                 # unit tests (Vitest) across the workspace
```

Database integration tests (ledger posting, sign-up and onboarding, the dashboard, Paystack connections, payments, customers and invoices, webhook events and payment posting, reconciliation, the agent's tools) are skipped unless `TEST_DATABASE_URL` points at a throwaway Postgres database, whose schema they wipe and rebuild on every run. See [packages/ledger](./packages/ledger/README.md).

Set `TEST_REDIS_URL` as well to run the end-to-end test that sends a signed webhook over HTTP, through a real BullMQ queue and worker, into the ledger (it also runs the queue and rate limit tests against real Redis, which need only `TEST_REDIS_URL`):

```bash
TEST_DATABASE_URL=postgresql://akonta:akonta@localhost:5432/akonta_test \
TEST_REDIS_URL=redis://localhost:6379/15 pnpm test
```

### End-to-end: the browser journey

`pnpm e2e` drives Chromium through an owner's first day against the real stack: sign up and open the books, connect Paystack, pay a GHS 150.00 test checkout, watch the worker book it (the payment turns Paid and revenue reads GHS 150.00), then ask the agent "How much did I make today?" and get that figure back, with the tool card it came from. It builds the web app and API, starts them and the worker on ports 3100/4100 (beside the dev ones), and rebuilds a throwaway database from the migrations first.

Paystack and Claude are local stand-ins (in [`e2e/src/fakes`](./e2e/src/fakes)), reached through `PAYSTACK_BASE_URL` and `ANTHROPIC_BASE_URL`, so no keys or network access are needed. The Paystack one speaks Paystack's wire format and signs its `charge.success` webhooks like Paystack; the Claude one plays a script that calls the real tools and words its answer from what they returned, so the agent loop, guardrail and stream are all exercised for real. Their own Vitest suites hold them to the API's Paystack client and the agent loop.

It needs PostgreSQL and Redis. The database's schema is wiped on every run, so its name must contain `e2e` or `test`:

```bash
createdb akonta_e2e                                          # once
pnpm --filter @akonta/e2e exec playwright install chromium   # once
pnpm e2e                                                      # build, then run the journey
E2E_DATABASE_URL=postgresql://u:p@host:5432/akonta_e2e E2E_REDIS_URL=redis://localhost:6379/14 pnpm e2e
pnpm --filter @akonta/e2e e2e:report                          # open the last HTML report
```

## Evals

How often does the agent get it right, and how often does it make something up? `pnpm evals` asks the real agent (same prompt, tools, loop and guardrail as `/v1/chat`) 54 questions about a seeded caterer's books and scores every answer pass or fail: right amounts and counts, the right invoices, nothing from another business, no figures it worked out itself, and polite refusals for what it cannot do. 16 of them are trick questions: false premises, invoices and payments that do not exist, another business's figures, a prompt injection, and sums, averages and percentages it must not work out. Needs Python 3.11+ and `ANTHROPIC_API_KEY`.

```bash
python3 -m pip install -r evals/requirements.txt
pnpm evals                 # score the agent; --model <id> to compare models
pnpm evals:publish         # write the last full run's results into the table below
pnpm evals:test            # the suite's own tests, offline
pnpm evals:lint            # Ruff over the suite
```

**Accuracy** is the share of questions answered correctly. **Hallucination rate** is the share of answers the owner would have seen that state an amount found in no tool result of that run and not in the question; the suite checks this itself rather than trusting the agent's guardrail.

<!-- evals:results:start -->
_Not measured yet: run `pnpm evals`, then `pnpm evals:publish` to fill in this table._
<!-- evals:results:end -->

See [evals/](./evals/README.md) for the cases, the scoring rules and how to add a case.

## Continuous integration

Every pull request (and every push to `main`) runs [`.github/workflows/ci.yml`](./.github/workflows/ci.yml):

| Job | Checks |
| --- | --- |
| Secrets and dependency audit | `pnpm secrets:scan` over every tracked file, and `pnpm audit --prod --audit-level high` (patched transitive versions are held under `overrides` in `pnpm-workspace.yaml`) |
| Lint and typecheck | `pnpm lint` (ESLint: typescript-eslint everywhere, React Hooks and Next.js rules in the web app) and `pnpm typecheck` |
| Build and test | `pnpm build`, then `pnpm test` with Postgres 16 and Redis 7 service containers, so the database, queue and webhook-to-ledger tests run instead of skipping |
| Docker Compose stack | Builds every image, starts `docker compose --profile app` with throwaway secrets and runs `docker/smoke.sh` (migrations applied, API healthy against Postgres, worker up, web app serving sign-in) |
| Browser journey (Playwright) | `pnpm e2e` with Postgres 16 and Redis 7 service containers; needs no secrets, and keeps the report, traces and screenshots when it fails |
| Migrations match the schema | `prisma migrate deploy` on an empty database, then `pnpm db:check` fails if `schema.prisma` changed without a migration |
| Eval suite (offline) | Ruff (`pnpm evals:lint`) and the suite's own tests (`pnpm evals:test`) |
| Evals (live agent) | `pnpm evals` against Claude, passing at 90% accuracy and a 0% hallucination rate; the score and every failed case appear on the job's summary page, and the JSON report is kept as an artifact |

Run the same checks locally before pushing:

```bash
pnpm lint && pnpm typecheck && pnpm build && pnpm test
pnpm secrets:scan && pnpm audit --prod --audit-level high
pnpm e2e
pnpm evals:lint && pnpm evals:test
pnpm evals --min-accuracy 90% --max-hallucination-rate 0   # what CI asks of the live agent
```

The live evals only run on pull requests from this repository once an `ANTHROPIC_API_KEY` [repository secret](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions) is set; without one they skip with a notice, and forks never see it. A full run is roughly 110 model calls. Optional repository variables tune them: `ANTHROPIC_MODEL`, `EVALS_MIN_ACCURACY` (default `0.9`) and `EVALS_MAX_HALLUCINATION_RATE` (default `0`). Dependabot opens grouped weekly updates for npm, pip and the workflow's actions.

## Scope

Ghana cedi only, Paystack only, one business per account. Mobile money and multi-currency come later.

## License

MIT
