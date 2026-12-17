-- AlterTable
ALTER TABLE "businesses" ADD COLUMN     "last_invoice_number" INTEGER NOT NULL DEFAULT 0;

-- Hand-written: Prisma does not model CHECK constraints.
ALTER TABLE "businesses"
  ADD CONSTRAINT "businesses_last_invoice_number_non_negative"
  CHECK ("last_invoice_number" >= 0);

-- Emails are normalised before they are stored, so the unique index on (business_id, email)
-- cannot be dodged with different capitals.
ALTER TABLE "customers"
  ADD CONSTRAINT "customers_email_lowercase"
  CHECK ("email" IS NULL OR "email" = lower("email"));

-- An invoice that has been sent records when.
ALTER TABLE "invoices"
  ADD CONSTRAINT "invoices_issued_at_once_sent"
  CHECK ("status" NOT IN ('OPEN', 'PAID') OR "issued_at" IS NOT NULL);

-- PAID means settled in full, at a known time. Overpaying is allowed: the money is real.
ALTER TABLE "invoices"
  ADD CONSTRAINT "invoices_paid_at_matches_status"
  CHECK (("status" = 'PAID') = ("paid_at" IS NOT NULL)),
  ADD CONSTRAINT "invoices_paid_in_full"
  CHECK ("status" <> 'PAID' OR "amount_paid_pesewas" >= "amount_pesewas");
