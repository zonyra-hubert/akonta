-- CreateEnum
CREATE TYPE "ReconciliationRunStatus" AS ENUM ('RUNNING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "ReconciliationIssueKind" AS ENUM ('MISSING_IN_LEDGER', 'AMOUNT_MISMATCH', 'FEE_MISMATCH', 'SETTLEMENT_TOTAL_MISMATCH', 'NOT_SETTLED');

-- CreateTable
CREATE TABLE "reconciliation_runs" (
    "id" TEXT NOT NULL,
    "business_id" TEXT NOT NULL,
    "status" "ReconciliationRunStatus" NOT NULL DEFAULT 'RUNNING',
    "period_start" TIMESTAMP(3) NOT NULL,
    "period_end" TIMESTAMP(3) NOT NULL,
    "settlements_checked" INTEGER NOT NULL DEFAULT 0,
    "transactions_checked" INTEGER NOT NULL DEFAULT 0,
    "issue_count" INTEGER NOT NULL DEFAULT 0,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    "failure_reason" TEXT,

    CONSTRAINT "reconciliation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_issues" (
    "id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "business_id" TEXT NOT NULL,
    "kind" "ReconciliationIssueKind" NOT NULL,
    "reference" TEXT,
    "settlement_id" TEXT,
    "ledger_pesewas" INTEGER,
    "paystack_pesewas" INTEGER,
    "detail" TEXT NOT NULL,

    CONSTRAINT "reconciliation_issues_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reconciliation_runs_business_id_started_at_idx" ON "reconciliation_runs"("business_id", "started_at");

-- CreateIndex
CREATE INDEX "reconciliation_issues_run_id_idx" ON "reconciliation_issues"("run_id");

-- CreateIndex
CREATE INDEX "reconciliation_issues_business_id_reference_idx" ON "reconciliation_issues"("business_id", "reference");

-- AddForeignKey
ALTER TABLE "reconciliation_runs" ADD CONSTRAINT "reconciliation_runs_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reconciliation_issues" ADD CONSTRAINT "reconciliation_issues_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "reconciliation_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reconciliation_issues" ADD CONSTRAINT "reconciliation_issues_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written: Prisma does not model CHECK constraints.
-- A period always runs forwards.
ALTER TABLE "reconciliation_runs"
  ADD CONSTRAINT "reconciliation_runs_period_forwards"
  CHECK ("period_start" < "period_end");

-- Counts are never negative.
ALTER TABLE "reconciliation_runs"
  ADD CONSTRAINT "reconciliation_runs_counts_nonnegative"
  CHECK ("settlements_checked" >= 0 AND "transactions_checked" >= 0 AND "issue_count" >= 0);

-- Only a finished run records when it finished.
ALTER TABLE "reconciliation_runs"
  ADD CONSTRAINT "reconciliation_runs_finished_at_matches_status"
  CHECK (("status" = 'RUNNING') = ("finished_at" IS NULL));

-- A failure always says why, and only a failure does.
ALTER TABLE "reconciliation_runs"
  ADD CONSTRAINT "reconciliation_runs_failure_reason_matches_status"
  CHECK (("status" = 'FAILED') = ("failure_reason" IS NOT NULL));

-- Every issue points at a payment or a settlement, and says what is wrong.
ALTER TABLE "reconciliation_issues"
  ADD CONSTRAINT "reconciliation_issues_has_subject"
  CHECK ("reference" IS NOT NULL OR "settlement_id" IS NOT NULL);

ALTER TABLE "reconciliation_issues"
  ADD CONSTRAINT "reconciliation_issues_detail_present"
  CHECK (length(trim("detail")) > 0);
