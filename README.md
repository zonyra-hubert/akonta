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
  mcp/        paystack-mcp server
  tsconfig/   shared TypeScript configs
```

## Getting started

Requirements: Node 22+, pnpm and PostgreSQL 16.

```bash
pnpm install
cp .env.example .env      # set DATABASE_URL, then AUTH_SECRET (see below)
pnpm db:migrate           # create the tables
pnpm dev
```

`AUTH_SECRET` signs session cookies. Generate one with `openssl rand -base64 32` and paste it into `.env`. Every app reads the single `.env` at the repo root.

- Web: http://localhost:3000 (create an account at `/sign-up`, then set up your business)
- API health check: http://localhost:4000/health (reports `database: "up"` once Postgres is reachable)

Database commands (`db:generate`, `db:migrate`, `db:deploy`, `db:studio`) and the schema conventions are documented in [packages/db](./packages/db/README.md).

## Tests

```bash
pnpm test                 # unit tests (Vitest) across the workspace
```

Database integration tests (ledger posting, sign-up and onboarding) are skipped unless `TEST_DATABASE_URL` points at a throwaway Postgres database, whose schema they wipe and rebuild on every run. See [packages/ledger](./packages/ledger/README.md).

## Scope

Ghana cedi only, Paystack only, one business per account. Mobile money and multi-currency come later.

## License

MIT
