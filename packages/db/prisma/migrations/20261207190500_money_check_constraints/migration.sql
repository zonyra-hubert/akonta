-- Prisma does not model CHECK constraints, so they live in hand-written SQL.
-- Prisma's diffing ignores them, which means future migrations will not drop them.

-- Ledger lines carry a positive magnitude; the side (DEBIT/CREDIT) carries the sign.
ALTER TABLE "journal_lines"
  ADD CONSTRAINT "journal_lines_amount_positive" CHECK ("amount_pesewas" > 0);

-- An idempotency key, when present, must be a real value.
ALTER TABLE "journal_entries"
  ADD CONSTRAINT "journal_entries_idempotency_key_not_blank"
  CHECK ("idempotency_key" IS NULL OR length(btrim("idempotency_key")) > 0);

ALTER TABLE "invoices"
  ADD CONSTRAINT "invoices_amount_positive" CHECK ("amount_pesewas" > 0),
  ADD CONSTRAINT "invoices_amount_paid_non_negative" CHECK ("amount_paid_pesewas" >= 0);

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_amount_positive" CHECK ("amount_pesewas" > 0),
  ADD CONSTRAINT "payments_fees_within_amount" CHECK ("fees_pesewas" >= 0 AND "fees_pesewas" <= "amount_pesewas");

-- ISO 4217 codes: three upper-case letters.
ALTER TABLE "businesses"
  ADD CONSTRAINT "businesses_currency_iso4217" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "invoices"
  ADD CONSTRAINT "invoices_currency_iso4217" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "payments"
  ADD CONSTRAINT "payments_currency_iso4217" CHECK ("currency" ~ '^[A-Z]{3}$');
