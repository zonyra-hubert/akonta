/**
 * Runs the Prisma-backed Paystack connection and payment stores against real PostgreSQL,
 * covering what fakes cannot: upserts, unique indexes and the CHECK constraints.
 *
 * Skipped unless TEST_DATABASE_URL is set (see src/testing/database.ts).
 */
import { randomBytes } from "node:crypto";
import { PaymentStatus, PaystackMode, createPrismaClient, type PrismaClient } from "@akonta/db";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sealSecret } from "../crypto/secret-box.js";
import { PrismaConnectionStore } from "../paystack/connection-store.js";
import { claimTestDatabase } from "../testing/database.js";
import { TEST_SECRET_KEY } from "../testing/paystack.js";
import { PrismaPaymentStore } from "./payment-store.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const key = randomBytes(32);

describe.skipIf(!databaseUrl)("Paystack connection and payment stores (PostgreSQL)", () => {
  let lock: pg.Client | undefined;
  let db: PrismaClient;
  let connections: PrismaConnectionStore;
  let payments: PrismaPaymentStore;
  let businessId: string;

  beforeAll(async () => {
    lock = await claimTestDatabase(databaseUrl!);
    db = createPrismaClient(databaseUrl);
    connections = new PrismaConnectionStore(db);
    payments = new PrismaPaymentStore(db);
  }, 60_000);

  afterAll(async () => {
    await db?.$disconnect();
    await lock?.end();
  });

  beforeEach(async () => {
    await db.payment.deleteMany();
    await db.paystackConnection.deleteMany();
    await db.business.deleteMany();
    ({ id: businessId } = await db.business.create({ data: { name: "Ama's Kitchen" } }));
  });

  const connectionFor = (id: string, last4 = "4567") => ({
    businessId: id,
    mode: PaystackMode.TEST,
    secretKeyCiphertext: sealSecret(TEST_SECRET_KEY, key, id),
    secretKeyLast4: last4,
    publicKey: null,
  });

  describe("PrismaConnectionStore", () => {
    it("creates, replaces and deletes a business's single connection", async () => {
      const created = await connections.upsert(connectionFor(businessId));
      expect(created).toMatchObject({ businessId, mode: PaystackMode.TEST, secretKeyLast4: "4567" });

      const replaced = await connections.upsert(connectionFor(businessId, "9999"));
      expect(replaced.secretKeyLast4).toBe("9999");
      expect(replaced.connectedAt.getTime()).toBeGreaterThanOrEqual(created.connectedAt.getTime());
      expect(await db.paystackConnection.count()).toBe(1);

      await expect(connections.find(businessId)).resolves.toMatchObject({ secretKeyLast4: "9999" });
      await expect(connections.delete(businessId)).resolves.toBe(true);
      await expect(connections.delete(businessId)).resolves.toBe(false);
      await expect(connections.find(businessId)).resolves.toBeNull();
    });

    it("refuses to store a plain-text secret key", async () => {
      await expect(
        connections.upsert({ ...connectionFor(businessId), secretKeyCiphertext: TEST_SECRET_KEY }),
      ).rejects.toThrow(/paystack_connections_secret_sealed/);
    });
  });

  describe("PrismaPaymentStore", () => {
    const pending = (reference: string, payerEmail = "ama@example.com") => ({
      businessId,
      reference,
      amountPesewas: 2_500,
      currency: "GHS",
      payerEmail,
      checkoutUrl: `https://checkout.paystack.com/${reference}`,
    });

    it("records a pending payment", async () => {
      const stored = await payments.createPending(pending("akt-int-0001"));
      expect(stored).toMatchObject({ ...pending("akt-int-0001"), status: PaymentStatus.PENDING });
      const row = await db.payment.findUniqueOrThrow({ where: { id: stored.id } });
      expect(row).toMatchObject({ amountPesewas: 2_500, payerEmail: "ama@example.com", journalEntryId: null });
    });

    it("rejects a reference the business already used", async () => {
      await payments.createPending(pending("akt-int-0002"));
      await expect(payments.createPending(pending("akt-int-0002"))).rejects.toThrow();
    });

    it("refuses a payer email that is not lower-case", async () => {
      await expect(payments.createPending(pending("akt-int-0003", "Ama@Example.com"))).rejects.toThrow(
        /payments_payer_email_lowercase/,
      );
    });
  });
});
