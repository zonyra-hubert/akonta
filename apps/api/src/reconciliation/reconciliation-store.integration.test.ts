/**
 * Runs the Prisma reconciliation store against real PostgreSQL: bookings read from journal
 * lines, per-business isolation, the run lifecycle in one transaction, and the CHECK
 * constraints on runs and issues.
 *
 * Skipped unless TEST_DATABASE_URL is set (see src/testing/database.ts).
 */
import { randomBytes } from "node:crypto";
import {
  JournalSource,
  PaystackMode,
  ReconciliationIssueKind,
  ReconciliationRunStatus,
  createPrismaClient,
  defaultAccountsFor,
  type PrismaClient,
} from "@akonta/db";
import { PrismaLedgerRepository, createLedgerService, type LedgerService } from "@akonta/ledger";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sealSecret } from "../crypto/secret-box.js";
import { paymentJournalEntry } from "../posting/payment-entry.js";
import { claimTestDatabase } from "../testing/database.js";
import { TEST_SECRET_KEY } from "../testing/paystack.js";
import { PrismaReconciliationStore } from "./reconciliation-store.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const PERIOD = { start: new Date("2026-12-01T00:00:00.000Z"), end: new Date("2026-12-15T00:00:00.000Z") };
const AT = new Date("2026-12-05T10:00:00.000Z");

describe.skipIf(!databaseUrl)("PrismaReconciliationStore (PostgreSQL)", () => {
  let lock: pg.Client | undefined;
  let db: PrismaClient;
  let store: PrismaReconciliationStore;
  let ledger: LedgerService;
  let businessId: string;
  let rivalId: string;

  beforeAll(async () => {
    lock = await claimTestDatabase(databaseUrl!);
    db = createPrismaClient(databaseUrl);
    store = new PrismaReconciliationStore(db);
    ledger = createLedgerService(new PrismaLedgerRepository(db));
  }, 60_000);

  afterAll(async () => {
    await db?.$disconnect();
    await lock?.end();
  });

  beforeEach(async () => {
    await db.reconciliationIssue.deleteMany();
    await db.reconciliationRun.deleteMany();
    await db.journalEntry.deleteMany();
    await db.account.deleteMany();
    await db.paystackConnection.deleteMany();
    await db.business.deleteMany();
    ({ id: businessId } = await db.business.create({ data: { name: "Ama's Kitchen" } }));
    ({ id: rivalId } = await db.business.create({ data: { name: "Kofi's Kente" } }));
    await db.account.createMany({ data: [...defaultAccountsFor(businessId), ...defaultAccountsFor(rivalId)] });
  });

  async function book(business: string, reference: string, amountPesewas: number, feesPesewas: number, occurredAt = AT) {
    await ledger.postEntry(
      paymentJournalEntry({ businessId: business, reference, amountPesewas, feesPesewas, occurredAt, channel: "card" }),
    );
  }

  it("lists businesses with Paystack connected", async () => {
    await db.paystackConnection.create({
      data: {
        businessId,
        mode: PaystackMode.TEST,
        secretKeyCiphertext: sealSecret(TEST_SECRET_KEY, randomBytes(32), businessId),
        secretKeyLast4: "4567",
      },
    });
    await expect(store.listConnectedBusinessIds()).resolves.toEqual([businessId]);
  });

  it("reads each payment's gross and fee from its journal lines", async () => {
    await book(businessId, "akt-aaa111", 30_000, 882);
    await book(businessId, "akt-bbb222", 20_000, 0);

    const bookings = await store.findBookings(businessId, ["akt-aaa111", "akt-bbb222", "akt-missing"]);

    expect([...bookings.values()].sort((a, b) => a.reference.localeCompare(b.reference))).toEqual([
      { reference: "akt-aaa111", grossPesewas: 30_000, feesPesewas: 882, occurredAt: AT },
      { reference: "akt-bbb222", grossPesewas: 20_000, feesPesewas: 0, occurredAt: AT },
    ]);
  });

  it("never returns another business's bookings, even under the same reference", async () => {
    await book(rivalId, "akt-aaa111", 30_000, 882);
    await expect(store.findBookings(businessId, ["akt-aaa111"])).resolves.toEqual(new Map());
    await expect(store.listBookingsBetween(businessId, PERIOD.start, PERIOD.end)).resolves.toEqual([]);
  });

  it("looks up more references than fit in one query", async () => {
    await book(businessId, "akt-aaa111", 30_000, 882);
    const references = [...Array.from({ length: 1_200 }, (_, i) => `akt-none${i}`), "akt-aaa111"];
    const bookings = await store.findBookings(businessId, references);
    expect([...bookings.keys()]).toEqual(["akt-aaa111"]);
  });

  it("lists payments booked in a half-open window, ignoring other entries", async () => {
    await book(businessId, "akt-start0", 1_000, 0, PERIOD.start);
    await book(businessId, "akt-inside", 2_000, 0, AT);
    await book(businessId, "akt-end000", 3_000, 0, PERIOD.end);
    await ledger.postEntry({
      businessId,
      occurredAt: AT,
      description: "Owner's capital",
      source: JournalSource.MANUAL,
      lines: [
        { accountCode: "1000", side: "DEBIT", amountPesewas: 50_000 },
        { accountCode: "3000", side: "CREDIT", amountPesewas: 50_000 },
      ],
    });

    const bookings = await store.listBookingsBetween(businessId, PERIOD.start, PERIOD.end);
    expect(bookings.map((b) => b.reference)).toEqual(["akt-start0", "akt-inside"]);
  });

  it("completes a run with its issues, and shows it as the latest", async () => {
    const runId = await store.startRun(businessId, PERIOD, PERIOD.end);
    await store.completeRun(
      runId,
      {
        settlementsChecked: 1,
        transactionsChecked: 2,
        findings: [
          {
            kind: ReconciliationIssueKind.FEE_MISMATCH,
            reference: "akt-aaa111",
            settlementId: "st_1",
            ledgerPesewas: 0,
            paystackPesewas: 882,
            detail: "Fee differs.",
          },
          {
            kind: ReconciliationIssueKind.SETTLEMENT_TOTAL_MISMATCH,
            reference: null,
            settlementId: "st_1",
            ledgerPesewas: null,
            paystackPesewas: 28_000,
            detail: "Payout differs.",
          },
        ],
      },
      new Date(PERIOD.end.getTime() + 5_000),
    );

    const run = await store.latestRun(businessId);
    expect(run).toMatchObject({
      id: runId,
      status: ReconciliationRunStatus.COMPLETED,
      settlementsChecked: 1,
      transactionsChecked: 2,
      issueCount: 2,
      failureReason: null,
    });
    expect(run?.issues.map((i) => i.kind).sort()).toEqual([
      ReconciliationIssueKind.FEE_MISMATCH,
      ReconciliationIssueKind.SETTLEMENT_TOTAL_MISMATCH,
    ]);
    await expect(store.latestRun(rivalId)).resolves.toBeNull();
  });

  it("fails a run once, and a failed run cannot be completed afterwards", async () => {
    const runId = await store.startRun(businessId, PERIOD, PERIOD.end);
    await store.failRun(runId, "Paystack   did not\nrespond.", PERIOD.end);
    await store.failRun(runId, "A second reason", PERIOD.end);

    await expect(store.completeRun(runId, { settlementsChecked: 0, transactionsChecked: 0, findings: [] }, PERIOD.end)).rejects.toThrow();
    expect(await store.latestRun(businessId)).toMatchObject({
      status: ReconciliationRunStatus.FAILED,
      failureReason: "Paystack did not respond.",
    });
  });

  it("returns the most recently started run", async () => {
    await store.startRun(businessId, PERIOD, new Date("2026-12-15T06:00:00.000Z"));
    const later = await store.startRun(businessId, PERIOD, new Date("2026-12-16T06:00:00.000Z"));
    expect((await store.latestRun(businessId))?.id).toBe(later);
  });

  it("enforces the CHECK constraints", async () => {
    await expect(store.startRun(businessId, { start: PERIOD.end, end: PERIOD.start }, PERIOD.end)).rejects.toThrow(
      /reconciliation_runs_period_forwards/,
    );
    const runId = await store.startRun(businessId, PERIOD, PERIOD.end);
    await expect(
      db.reconciliationIssue.create({
        data: { runId, businessId, kind: ReconciliationIssueKind.NOT_SETTLED, detail: "No subject" },
      }),
    ).rejects.toThrow(/reconciliation_issues_has_subject/);
    await expect(
      db.reconciliationRun.update({ where: { id: runId }, data: { status: ReconciliationRunStatus.FAILED, finishedAt: PERIOD.end } }),
    ).rejects.toThrow(/reconciliation_runs_failure_reason_matches_status/);
  });
});
