-- CreateEnum
CREATE TYPE "AgentActionKind" AS ENUM ('CREATE_INVOICE', 'SEND_REMINDER');

-- CreateEnum
CREATE TYPE "AgentActionStatus" AS ENUM ('PENDING', 'DECLINED', 'APPROVED', 'EXECUTED', 'FAILED');

-- CreateTable
CREATE TABLE "agent_actions" (
    "id" TEXT NOT NULL,
    "business_id" TEXT NOT NULL,
    "kind" "AgentActionKind" NOT NULL,
    "params" JSONB NOT NULL,
    "summary" TEXT NOT NULL,
    "status" "AgentActionStatus" NOT NULL DEFAULT 'PENDING',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "result" JSONB,
    "failure_reason" TEXT,

    CONSTRAINT "agent_actions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agent_actions_business_id_status_idx" ON "agent_actions"("business_id", "status");

-- AddForeignKey
ALTER TABLE "agent_actions" ADD CONSTRAINT "agent_actions_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written: Prisma does not model CHECK constraints.
-- The owner reads the summary on the approval card, so there is always one.
ALTER TABLE "agent_actions"
  ADD CONSTRAINT "agent_actions_summary_present"
  CHECK (length(trim("summary")) > 0);

-- Every decision records when it was made; a pending action has none.
ALTER TABLE "agent_actions"
  ADD CONSTRAINT "agent_actions_decided_at_matches_status"
  CHECK (("status" = 'PENDING') = ("decided_at" IS NULL));

-- Only a finished action records when it finished.
ALTER TABLE "agent_actions"
  ADD CONSTRAINT "agent_actions_completed_at_matches_status"
  CHECK (("status" IN ('EXECUTED', 'FAILED')) = ("completed_at" IS NOT NULL));

-- A failure always says why, and only a failure does.
ALTER TABLE "agent_actions"
  ADD CONSTRAINT "agent_actions_failure_reason_matches_status"
  CHECK (("status" = 'FAILED') = ("failure_reason" IS NOT NULL));
