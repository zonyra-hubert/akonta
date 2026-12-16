# @akonta/ledger

The double-entry ledger service. Every money movement in Akonta (a Paystack payment, an invoice, a manual adjustment) becomes one journal entry posted through this package, and no entry is stored unless its debits equal its credits.

## Usage

```ts
import { getPrisma, EntrySide, JournalSource, SYSTEM_ACCOUNT_CODES } from "@akonta/db";
import { PrismaLedgerRepository, createLedgerService } from "@akonta/ledger";

const ledger = createLedgerService(new PrismaLedgerRepository(getPrisma()));

// A GHS 100 Paystack sale with a GHS 1.95 fee.
const { entry, created } = await ledger.postEntry({
  businessId,
  occurredAt: "2026-12-08T09:30:00Z",
  description: "Paystack payment T123",
  source: JournalSource.PAYMENT,
  idempotencyKey: "paystack:charge.success:T123",
  lines: [
    { accountCode: SYSTEM_ACCOUNT_CODES.PAYSTACK_BALANCE, side: EntrySide.DEBIT, amountPesewas: 9_805 },
    { accountCode: SYSTEM_ACCOUNT_CODES.PAYMENT_FEES, side: EntrySide.DEBIT, amountPesewas: 195 },
    { accountCode: SYSTEM_ACCOUNT_CODES.SALES_REVENUE, side: EntrySide.CREDIT, amountPesewas: 10_000 },
  ],
});
```

## What `postEntry` checks, in order

1. **Shape** (Zod): business, valid date, non-blank description, 2 to 100 lines, at least one debit and one credit, every amount a positive whole number of pesewas that fits the `INTEGER` column.
2. **Balance**: total debits must equal total credits, exactly. Integer pesewas mean there is no rounding tolerance.
3. **Idempotency**: if the key was used before, the original entry is returned with `created: false`. If the same key arrives with *different* money movements, it throws instead, because that is a caller bug, not a retry.
4. **Accounts**: every code must exist in this business's chart of accounts and must not be archived.

Only then is the entry written, together with its lines in a single transaction.

## Reports

```ts
import { PrismaLedgerReportRepository, createLedgerReports } from "@akonta/ledger";

const reports = createLedgerReports(new PrismaLedgerReportRepository(getPrisma()));
const pesewas = await reports.revenue(businessId, { from: startOfDay, to: now });
```

- **Revenue** is credits less debits across every `REVENUE` account, so refunds and corrections reduce it and it can be negative. Paystack sales count gross; the fee is an expense.
- **Ranges are half-open** (`from` included, `to` excluded), so back-to-back periods never share an entry.
- **Reading is separate from posting.** Reports take a `LedgerReportRepository`, which has no way to write.

## Errors

Every deliberate failure extends `LedgerError` and has a stable `code`, so API handlers and the agent can map them without parsing messages.

| Error | `code` | When |
| --- | --- | --- |
| `InvalidEntryError` | `INVALID_ENTRY` | Bad input; `issues` lists each field path and problem |
| `UnbalancedEntryError` | `UNBALANCED_ENTRY` | Debits != credits; carries both totals and the difference |
| `UnknownAccountError` | `UNKNOWN_ACCOUNT` | An account code is not in the business's chart |
| `ArchivedAccountError` | `ARCHIVED_ACCOUNT` | An account has been archived |
| `IdempotencyConflictError` | `IDEMPOTENCY_CONFLICT` | A key was reused for a different transaction |
| `InvalidDateRangeError` | `INVALID_DATE_RANGE` | A report's dates are invalid or run backwards |

## Design

- **Rules in the service, storage behind a port.** `LedgerRepository` only reads and writes rows. `PrismaLedgerRepository` is used in production and `InMemoryLedgerRepository` in unit tests, so the posting rules are tested without a database.
- **Idempotency is enforced twice.** The service looks the key up first; the unique `(business_id, idempotency_key)` index catches concurrent retries that both pass the lookup. The loser's unique violation becomes `IdempotencyKeyTakenError`, and the service answers it with the winner's entry.
- **"Same transaction"** means the same `occurredAt`, `source` and set of `(account, side, amount)` movements. Descriptions and memos are free text and may change between retries.
- **Money helpers.** `sumPesewas` adds exactly and refuses to overflow; `formatGhs(123456)` gives `"GHS 1,234.56"`.

## Tests

```bash
pnpm --filter @akonta/ledger test
```

The PostgreSQL integration tests run only when `TEST_DATABASE_URL` points at a throwaway database. Its `public` schema is dropped and rebuilt from the migrations on each run.

```bash
TEST_DATABASE_URL=postgresql://akonta:akonta@localhost:5432/akonta_test pnpm test
```
