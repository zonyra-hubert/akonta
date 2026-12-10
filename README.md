# Akonta

**An open-source AI bookkeeper for small businesses in Ghana.**

A trader connects Paystack and every payment lands in a double-entry ledger that always balances. The owner asks plain questions ("How much did I make this week?", "Who still owes me?") and an AI agent answers by calling tools over the ledger. It never guesses a number.

> Status: in active development, built in public over 30 days. See [PROGRESS.md](./PROGRESS.md).

## What it will include

- **Merchant dashboard**: Next.js App Router, Server Components, streaming chat UI
- **Payments backend**: Paystack webhooks with signature checks and idempotency, so a retried event never posts twice
- **Double-entry ledger**: PostgreSQL + Prisma, amounts stored as integer pesewas
- **AI agent**: Claude tool use over the ledger, with human approval for any write action
- **`paystack-mcp`**: a standalone MCP server published to npm
- **Eval suite (Python)**: scored questions that measure answer accuracy and hallucination rate

## Repository layout

```
apps/
  web/        Next.js dashboard (port 3000)
  api/        Express API (port 4000)
packages/
  db/         Prisma schema + client
  ledger/     double-entry ledger service (balanced, idempotent posting)
  paystack/   typed Paystack API client (Zod-checked responses, stable error codes)
  service-auth/ short-lived tokens the web app uses to call the API for a user
  mcp/        paystack-mcp server
  tsconfig/   shared TypeScript configs
```

## Getting started

Requirements: Node 22+, pnpm and PostgreSQL 16.

```bash
pnpm install
cp .env.example .env      # set DATABASE_URL, AUTH_SECRET and PAYSTACK_KEY_ENCRYPTION_KEY
pnpm db:migrate           # create the tables
pnpm dev
```

`AUTH_SECRET` signs session cookies and the web-to-API service tokens; `PAYSTACK_KEY_ENCRYPTION_KEY` encrypts each business's Paystack secret key at rest. Generate each with `openssl rand -base64 32` and paste them into `.env`. Every app reads the single `.env` at the repo root, and the API refuses to start without them.

- Web: http://localhost:3000 (create an account at `/sign-up`, then set up your business)
- API health check: http://localhost:4000/health (reports `database: "up"` once Postgres is reachable)

### Connecting Paystack (test mode)

1. Create a free account at [paystack.com](https://paystack.com) and stay in **Test mode**.
2. Copy the test secret key (`sk_test_…`) from **Settings → API Keys & Webhooks**.
3. Paste it into the Paystack card on the dashboard. Akonta checks it with Paystack, then stores it encrypted; only its last four characters are ever shown again. Live keys are refused for now.
4. Use **Try a test payment** to open a Paystack checkout and pay with one of Paystack's [test cards](https://paystack.com/docs/payments/test-payments). Paystack sends you back to the dashboard and the payment is stored as pending; webhooks that confirm it arrive on day 6.

The web app never sends a session cookie or key to the API from the browser. Its server mints a one-minute token for the signed-in user (see [packages/service-auth](./packages/service-auth/src/service-token.ts)), and the API exposes:

| Method | Path | What it does |
| --- | --- | --- |
| `GET` | `/v1/paystack/connection` | The business's connection (mode, last four of the key), or `null` |
| `PUT` | `/v1/paystack/connection` | Verify `{ secretKey, publicKey? }` with Paystack and store it sealed |
| `DELETE` | `/v1/paystack/connection` | Forget the keys |
| `POST` | `/v1/payments/initialize` | Start a checkout for `{ amountPesewas, email }`; returns `201 { payment }` with the checkout URL |

Errors always look like `{ "error": { "code": "…", "message": "…" } }`.

Database commands (`db:generate`, `db:migrate`, `db:deploy`, `db:studio`) and the schema conventions are documented in [packages/db](./packages/db/README.md).

## Tests

```bash
pnpm test                 # unit tests (Vitest) across the workspace
```

Database integration tests (ledger posting, sign-up and onboarding, Paystack connections and payments) are skipped unless `TEST_DATABASE_URL` points at a throwaway Postgres database, whose schema they wipe and rebuild on every run. See [packages/ledger](./packages/ledger/README.md).

## Scope

Ghana cedi only, Paystack only, one business per account. Mobile money and multi-currency come later.

## License

MIT
