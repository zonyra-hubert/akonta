# Build log

One day of the 30-day plan per commit.

| Day | Date | Shipped |
| --- | --- | --- |
| 1 | 2026-12-06 | Monorepo setup (pnpm + Turborepo), Next.js web app, Express API with `/health`, shared TypeScript configs, README |
| 2 | 2026-12-07 | Prisma 7 schema in `packages/db` (Business, Account, JournalEntry, JournalLine, Customer, Invoice, Payment), initial migration with money CHECK constraints, shared client, default chart of accounts, DB-aware `/health` |
| 3 | 2026-12-08 | `@akonta/ledger`: Zod-validated journal posting that rejects any entry where debits != credits, rejects unknown/archived accounts, replays idempotency keys safely (incl. concurrent retries); Prisma + in-memory repositories; Vitest unit tests and opt-in Postgres integration tests |
