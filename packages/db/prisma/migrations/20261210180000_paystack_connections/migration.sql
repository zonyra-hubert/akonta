-- CreateEnum
CREATE TYPE "PaystackMode" AS ENUM ('TEST', 'LIVE');

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "checkout_url" TEXT,
ADD COLUMN     "payer_email" TEXT;

-- CreateTable
CREATE TABLE "paystack_connections" (
    "id" TEXT NOT NULL,
    "business_id" TEXT NOT NULL,
    "mode" "PaystackMode" NOT NULL,
    "secret_key_ciphertext" TEXT NOT NULL,
    "secret_key_last4" CHAR(4) NOT NULL,
    "public_key" TEXT,
    "connected_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "paystack_connections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "paystack_connections_business_id_key" ON "paystack_connections"("business_id");

-- AddForeignKey
ALTER TABLE "paystack_connections" ADD CONSTRAINT "paystack_connections_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written: Prisma does not model CHECK constraints.
-- A plain-text key can never be stored by mistake: the column must hold our sealed
-- envelope ("v1.<iv>.<tag>.<ciphertext>"), and a raw Paystack key starts with "sk_".
ALTER TABLE "paystack_connections"
  ADD CONSTRAINT "paystack_connections_secret_sealed"
  CHECK ("secret_key_ciphertext" LIKE 'v1.%');

-- Payer emails are normalised before they are stored.
ALTER TABLE "payments"
  ADD CONSTRAINT "payments_payer_email_lowercase"
  CHECK ("payer_email" IS NULL OR "payer_email" = lower("payer_email"));
