-- CreateEnum
CREATE TYPE "PaystackEventStatus" AS ENUM ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED');

-- CreateTable
CREATE TABLE "paystack_events" (
    "id" TEXT NOT NULL,
    "business_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "reference" TEXT,
    "raw_body" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "PaystackEventStatus" NOT NULL DEFAULT 'RECEIVED',
    "delivery_count" INTEGER NOT NULL DEFAULT 1,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_delivered_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),

    CONSTRAINT "paystack_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "paystack_events_status_received_at_idx" ON "paystack_events"("status", "received_at");

-- CreateIndex
CREATE INDEX "paystack_events_business_id_reference_idx" ON "paystack_events"("business_id", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "paystack_events_business_id_idempotency_key_key" ON "paystack_events"("business_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "paystack_events" ADD CONSTRAINT "paystack_events_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written: Prisma does not model CHECK constraints.
-- Every row is at least one real delivery, and holds a body to re-verify.
ALTER TABLE "paystack_events"
  ADD CONSTRAINT "paystack_events_delivery_count_positive"
  CHECK ("delivery_count" >= 1);

ALTER TABLE "paystack_events"
  ADD CONSTRAINT "paystack_events_raw_body_present"
  CHECK (length("raw_body") > 0);

-- A processed, ignored or failed event records when that happened; a waiting one has not.
ALTER TABLE "paystack_events"
  ADD CONSTRAINT "paystack_events_processed_at_matches_status"
  CHECK (("status" = 'RECEIVED') = ("processed_at" IS NULL));
