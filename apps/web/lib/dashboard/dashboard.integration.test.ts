/**
 * Runs the dashboard's reads against real PostgreSQL: the revenue summary through the ledger
 * and the recent payments query, side by side on two businesses.
 *
 * Skipped unless TEST_DATABASE_URL is set. That database's `public` schema is DROPPED and
 * rebuilt from the migrations on every run, so never point it at real data.
 */
import {
  EntrySide,
  PaymentStatus,
  SYSTEM_ACCOUNT_CODES,
  createPrismaClient,
  defaultAccountsFor,
  type Prisma,
  type PrismaClient,
} from "@akonta/db";
import {
  PrismaLedgerReportRepository,
  PrismaLedgerRepository,
  createLedgerReports,
  createLedgerService,
} from "@akonta/ledger";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listRecentPayments } from "@/lib/payments/recent-payments";
import { claimTestDatabase } from "@/lib/testing/database";
import { loadRevenueSummary } from "./revenue-summary";

const databaseUrl = process.env.TEST_DATABASE_URL;
/** A Wednesday afternoon. */
const NOW = new Date("2026-12-16T14:00:00.000Z");

describe.skipIf(!databaseUrl)("dashboard reads (PostgreSQL)", () => {
  let lock: pg.Client | undefined;
  let db: PrismaClient;
  let ama: string;
  let kofi: string;

  async function openBooks(name: string): Promise<string> {
    const { id } = await db.business.create({ data: { name } });
    await db.account.createMany({ data: defaultAccountsFor(id) });
    return id;
  }

  async function sell(businessId: string, amountPesewas: number, occurredAt: string): Promise<void> {
    await createLedgerService(new PrismaLedgerRepository(db)).postEntry({
      businessId,
      occurredAt,
      description: "Cash sale",
      lines: [
        { accountCode: SYSTEM_ACCOUNT_CODES.CASH, side: EntrySide.DEBIT, amountPesewas },
        { accountCode: SYSTEM_ACCOUNT_CODES.SALES_REVENUE, side: EntrySide.CREDIT, amountPesewas },
      ],
    });
  }

  function addPayment(businessId: string, reference: string, extra: Partial<Prisma.PaymentUncheckedCreateInput> = {}) {
    return db.payment.create({ data: { businessId, reference, amountPesewas: 1_000, ...extra } });
  }

  beforeAll(async () => {
    lock = await claimTestDatabase(databaseUrl!);
    db = createPrismaClient(databaseUrl);
  }, 60_000);

  afterAll(async () => {
    await db?.$disconnect();
    await lock?.end();
  });

  beforeEach(async () => {
    // Fresh businesses per test; isolation between them is part of what is being tested.
    [ama, kofi] = await Promise.all([openBooks("Ama's Kitchen"), openBooks("Kofi Prints")]);
  });

  it("summarises each business's own books", async () => {
    await sell(ama, 1_500, "2026-12-16T09:00:00Z");
    await sell(ama, 1_000, "2026-12-15T09:00:00Z");
    await sell(ama, 4_000, "2026-11-10T09:00:00Z");
    await sell(kofi, 99_999, "2026-12-16T09:00:00Z");

    const summary = await loadRevenueSummary(createLedgerReports(new PrismaLedgerReportRepository(db)), ama, NOW);
    expect(summary).toEqual([
      { period: "today", revenuePesewas: 1_500, change: { kind: "up", percent: 50 } },
      { period: "week", revenuePesewas: 2_500, change: { kind: "no-baseline" } },
      { period: "month", revenuePesewas: 2_500, change: { kind: "down", percent: 38 } },
    ]);
  });

  it("lists only this business's payments, newest first, up to the limit", async () => {
    await addPayment(ama, "first", { createdAt: new Date("2026-12-14T09:00:00Z") });
    await addPayment(ama, "third", { createdAt: new Date("2026-12-16T09:00:00Z") });
    await addPayment(ama, "second", { createdAt: new Date("2026-12-15T09:00:00Z") });
    await addPayment(kofi, "not-hers", { createdAt: new Date("2026-12-16T10:00:00Z") });

    const references = async (limit?: number) =>
      (await listRecentPayments(db, ama, limit)).map((payment) => payment.reference);
    await expect(references()).resolves.toEqual(["third", "second", "first"]);
    await expect(references(2)).resolves.toEqual(["third", "second"]);
  });

  it("reads the customer's name through the relation", async () => {
    const customer = await db.customer.create({ data: { businessId: ama, name: "Esi Owusu" } });
    await addPayment(ama, "akt-esi", {
      customerId: customer.id,
      payerEmail: "esi@example.com",
      status: PaymentStatus.SUCCESS,
      channel: "mobile_money",
      paidAt: NOW,
    });
    const [payment] = await listRecentPayments(db, ama);
    expect(payment).toMatchObject({ payer: "Esi Owusu", channel: "Mobile money", status: "SUCCESS", at: NOW });
  });

  it("is empty for a business with no payments", async () => {
    await expect(listRecentPayments(db, ama)).resolves.toEqual([]);
  });
});
