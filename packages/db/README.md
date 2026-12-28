# @akonta/db

Prisma schema, migrations and the shared database client for Akonta.

Built on Prisma 7 with the Rust-free `prisma-client` generator and the `pg` driver adapter. The generated client lives in `src/generated` (gitignored) and is compiled into `dist` with the rest of the package.

## Data model

```
User ── (owns one) Business
Business ─┬─ PaystackConnection (at most one)
          ├─ PaystackEvent (verified webhook deliveries)
          ├─ AgentAction (changes the agent proposed, awaiting approval)
          ├─ Account ────────┐
          ├─ JournalEntry ── JournalLine (debit/credit one Account)
          ├─ Customer ── Invoice
          └─ Payment ── (optional) Customer, Invoice, JournalEntry
```

| Model | What it is |
| --- | --- |
| `Business` | The tenant. Every other row belongs to exactly one business. |
| `Account` | A line of the chart of accounts: `ASSET`, `LIABILITY`, `EQUITY`, `REVENUE` or `EXPENSE`. |
| `JournalEntry` | One balanced, immutable ledger transaction. |
| `JournalLine` | A debit or credit of a positive pesewa amount against one account. |
| `Customer` | Someone who pays the business. |
| `Invoice` | A request for payment: `DRAFT` → `OPEN` → `PAID`, or `VOID`. |
| `Payment` | A Paystack transaction. A successful one is posted as exactly one journal entry. |
| `PaystackConnection` | A business's Paystack keys: mode, encrypted secret key, its last four characters and the public key. |
| `PaystackEvent` | A verified Paystack webhook, stored as received. One row per event however many times Paystack retries it; `RECEIVED` until the background job acts on it. |
| `AgentAction` | A change the finance agent proposed (create an invoice, send a reminder). `PENDING` until the owner approves or declines it; approving claims it (`APPROVED`) in one conditional update, then it ends `EXECUTED` or `FAILED`. Expires if nobody decides. |
| `User` | Someone who signs in. Owns at most one business; `businessId` is null until onboarding is done. |

## Conventions

- **Money is integer pesewas** (`amountPesewas`, 1 GHS = 100 pesewas). No floats anywhere. A Postgres `INTEGER` caps a single amount at GHS 21,474,836.47, which is plenty for a small business.
- **Every query filters by `businessId`.** Uniqueness is scoped per business too: account codes, invoice numbers, payment references, customer emails, idempotency keys.
- **Idempotency is enforced by the database.** `JournalEntry` has a unique `(businessId, idempotencyKey)`, and `Payment` has a unique `(businessId, reference)`, and `PaystackEvent` has a unique `(businessId, idempotencyKey)`, so a retried Paystack webhook is stored once and cannot post twice.
- **Nothing financial is cascade-deleted.** All foreign keys are `ON DELETE RESTRICT`, except journal lines, which belong to their entry. Archive accounts and void invoices instead of deleting them.
- **Invariants live in Postgres as well as in code.** `CHECK` constraints require positive line, invoice and payment amounts, fees between zero and the amount, non-blank idempotency keys and three-letter currency codes; an invoice is `PAID` only with a `paidAt` and its full amount received. Prisma does not model `CHECK` constraints, so they are in a hand-written migration.
- **Invoice numbers are gapless.** `Business.lastInvoiceNumber` is incremented in the same transaction that inserts the invoice: the row lock makes concurrent invoices queue for a number, and a rollback gives it back. A Postgres sequence would leave gaps.
- **Users are not tenant data.** A `User` points at the business it owns rather than belonging to one. Emails are stored lower-cased (a `CHECK` constraint enforces it) and passwords only as scrypt hashes.
- **Secrets are never stored in plain text.** A Paystack secret key is sealed with AES-256-GCM by the API before it reaches the database, and a `CHECK` constraint rejects anything that is not a sealed envelope.
- The balance rule (debits equal credits per entry) spans several rows, so the ledger service enforces it when posting.

## Usage

```ts
import { defaultAccountsFor, getPrisma } from "@akonta/db";

const db = getPrisma();
const business = await db.business.create({ data: { name: "Ama's Kitchen" } });
await db.account.createMany({ data: defaultAccountsFor(business.id) });
```

- `getPrisma()` returns one lazily created client per process. Importing the package for types or enums never needs a database.
- `createPrismaClient(url)` builds an isolated client, e.g. for tests against a throwaway database.
- `disconnectPrisma()` closes the shared pool on shutdown.
- `DEFAULT_CHART_OF_ACCOUNTS` and `SYSTEM_ACCOUNT_CODES` describe the starter accounts every business gets.

## Commands

Run from the repo root. `DATABASE_URL` is read from the root `.env`.

| Command | Does |
| --- | --- |
| `pnpm db:generate` | Regenerate the Prisma client after editing `schema.prisma` |
| `pnpm db:migrate` | Create and apply a migration in development (`prisma migrate dev`) |
| `pnpm db:deploy` | Apply pending migrations in production or CI (`prisma migrate deploy`) |
| `pnpm db:check` | Fail if the migrated database differs from `schema.prisma`, i.e. a schema change has no migration (CI runs this on a fresh database after `db:deploy`) |
| `pnpm db:studio` | Browse the data in Prisma Studio |

To add a `CHECK` constraint or other SQL Prisma cannot express, run `pnpm --filter @akonta/db exec prisma migrate dev --create-only --name <name>`, edit the generated `migration.sql`, then run `pnpm db:migrate`.
