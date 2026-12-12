-- AlterTable
ALTER TABLE "paystack_events" ADD COLUMN     "failure_reason" TEXT;

-- Hand-written: Prisma does not model CHECK constraints.
-- Only a FAILED event explains itself; every other status leaves the reason empty.
ALTER TABLE "paystack_events"
  ADD CONSTRAINT "paystack_events_failure_reason_only_when_failed"
  CHECK ("failure_reason" IS NULL OR "status" = 'FAILED');
