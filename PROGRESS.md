# Build log

One day of the 30-day plan per commit.

| Day | Date | Shipped |
| --- | --- | --- |
| 1 | 2026-12-06 | Monorepo setup (pnpm + Turborepo), Next.js web app, Express API with `/health`, shared TypeScript configs, README |
| 2 | 2026-12-07 | Prisma 7 schema in `packages/db` (Business, Account, JournalEntry, JournalLine, Customer, Invoice, Payment), initial migration with money CHECK constraints, shared client, default chart of accounts, DB-aware `/health` |
| 3 | 2026-12-08 | `@akonta/ledger`: Zod-validated journal posting that rejects any entry where debits != credits, rejects unknown/archived accounts, replays idempotency keys safely (incl. concurrent retries); Prisma + in-memory repositories; Vitest unit tests and opt-in Postgres integration tests |
| 4 | 2026-12-09 | Auth.js credentials sign-up/sign-in (scrypt hashes, JWT sessions, edge-safe route protection, open-redirect-safe callbacks) and business onboarding that opens the books with the default chart of accounts in one race-safe transaction; `User` model + migration; Vitest unit tests and opt-in Postgres tests |
| 5 | 2026-12-10 | Paystack test-mode connect and payment initialise: `@akonta/paystack` typed client, keys verified with Paystack then sealed with AES-256-GCM (business id as AAD), short-lived HKDF-derived service tokens from web to API, `/v1/paystack/connection` and `POST /v1/payments/initialize` (pending payment, Paystack-safe references), dashboard connect card and test checkout; unit, route and opt-in Postgres tests |
| 6 | 2026-12-11 | Paystack webhook receiver: per-business `POST /webhooks/paystack/:businessId` verifies the HMAC-SHA512 signature on the raw bytes (constant-time, key unsealed only for the check), stores each event once in `paystack_events` (raw body + JSONB, `RECEIVED`) under a per-business idempotency key so retries, even concurrent ones, only bump a delivery count; cross-tenant and malformed events refused; webhook URL shown on the dashboard; unit, HTTP and opt-in Postgres tests |
| 7 | 2026-12-12 | Background posting of Paystack payments: the webhook receiver queues each stored event on BullMQ (job id = event id), a separate worker books every `charge.success` as one balanced entry (DR Paystack balance net, DR fees, CR sales gross) under a per-reference idempotency key, then settles the payment and event in one transaction; mismatched or unbookable charges are parked as `FAILED` with a reason, outages retried with backoff, lost jobs recovered by a sweep; unit tests, Postgres tests and an end-to-end webhook-to-ledger test through real Redis |
