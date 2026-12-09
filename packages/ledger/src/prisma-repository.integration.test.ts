/**
 * Runs the ledger service against a real PostgreSQL database through Prisma, proving the
 * repository honours the contract the unit tests assume (atomic inserts, unique
 * idempotency keys, CHECK constraints).
 *
 * Skipped unless TEST_DATABASE_URL is set. That database's `public` schema is DROPPED and
 * rebuilt from the migrations on every run, so never point it at real data.
 */
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  EntrySide,
  JournalSource,
  SYSTEM_ACCOUNT_CODES,
  createPrismaClient,
  defaultAccountsFor,
  type PrismaClient,
} from "@akonta/db";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { IdempotencyConflictError, UnbalancedEntryError } from "./errors.js";
import { createLedgerService, type LedgerService } from "./ledger-service.js";
import { PrismaLedgerRepository } from "./prisma-repository.js";
import { IdempotencyKeyTakenError } from "./repository.js";
import type { PostEntryInput } from "./schema.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const MIGRATIONS_DIR = fileURLToPath(new URL("../../db/prisma/migrations", import.meta.url));
const { CASH, SALES_REVENUE } = SYSTEM_ACCOUNT_CODES;

/** Recreates the public schema and applies every migration in order. */
async function resetDatabase(url: string): Promise<void> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    const migrations = (await readdir(MIGRATIONS_DIR, { withFileTypes: true }))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    for (const name of migrations) {
      await client.query(await readFile(`${MIGRATIONS_DIR}/${name}/migration.sql`, "utf8"));
    }
  } finally {
    await client.end();
  }
}

/**
 * Integration suites in different packages share TEST_DATABASE_URL and Turbo runs them in
 * parallel, so each holds this session-level advisory lock from reset to teardown and
 * they never rebuild the schema under each other. Closing the client releases the lock.
 */
const TEST_DATABASE_LOCK = 727_274;

async function claimTestDatabase(url: string): Promise<pg.Client> {
  const lock = new pg.Client({ connectionString: url });
  await lock.connect();
  try {
    await lock.query("SELECT pg_advisory_lock($1)", [TEST_DATABASE_LOCK]);
    await resetDatabase(url);
    return lock;
  } catch (error) {
    await lock.end();
    throw error;
  }
}

describe.skipIf(!databaseUrl)("PrismaLedgerRepository (PostgreSQL)", () => {
  let lock: pg.Client | undefined;
  let db: PrismaClient;
  let repository: PrismaLedgerRepository;
  let ledger: LedgerService;
  let businessId: string;

  function cashSale(overrides: Partial<PostEntryInput> = {}): PostEntryInput {
    return {
      businessId,
      occurredAt: new Date("2026-12-08T12:00:00.000Z"),
      description: "Cash sale",
      source: JournalSource.MANUAL,
      lines: [
        { accountCode: CASH, side: EntrySide.DEBIT, amountPesewas: 2_500, memo: "till 1" },
        { accountCode: SALES_REVENUE, side: EntrySide.CREDIT, amountPesewas: 2_500 },
      ],
      ...overrides,
    };
  }

  beforeAll(async () => {
    lock = await claimTestDatabase(databaseUrl!);
    db = createPrismaClient(databaseUrl);
    repository = new PrismaLedgerRepository(db);
    ledger = createLedgerService(repository);
  }, 60_000);

  afterAll(async () => {
    await db?.$disconnect();
    await lock?.end();
  });

  beforeEach(async () => {
    const business = await db.business.create({ data: { name: "Ama's Kitchen" } });
    await db.account.createMany({ data: defaultAccountsFor(business.id) });
    businessId = business.id;
  });

  it("stores an entry and its lines and reads them back", async () => {
    const { entry, created } = await ledger.postEntry(cashSale());
    expect(created).toBe(true);
    expect(entry.lines).toHaveLength(2);
    expect(entry.lines[0]).toMatchObject({ accountCode: CASH, memo: "till 1" });

    const stored = await db.journalLine.aggregate({
      where: { entryId: entry.id },
      _sum: { amountPesewas: true },
      _count: true,
    });
    expect(stored).toMatchObject({ _count: 2, _sum: { amountPesewas: 5_000 } });
  });

  it("replays an idempotent post without inserting a second row", async () => {
    const input = cashSale({ idempotencyKey: "pos:receipt:42" });
    const first = await ledger.postEntry(input);
    const second = await ledger.postEntry(input);

    expect(second).toEqual({ entry: first.entry, created: false });
    expect(await db.journalEntry.count({ where: { businessId } })).toBe(1);
  });

  it("refuses a reused key with different amounts", async () => {
    await ledger.postEntry(cashSale({ idempotencyKey: "pos:receipt:43" }));
    const different = cashSale({
      idempotencyKey: "pos:receipt:43",
      lines: [
        { accountCode: CASH, side: EntrySide.DEBIT, amountPesewas: 9_000 },
        { accountCode: SALES_REVENUE, side: EntrySide.CREDIT, amountPesewas: 9_000 },
      ],
    });
    await expect(ledger.postEntry(different)).rejects.toBeInstanceOf(IdempotencyConflictError);
  });

  it("maps the unique-key violation to IdempotencyKeyTakenError", async () => {
    const { entry } = await ledger.postEntry(cashSale({ idempotencyKey: "pos:receipt:44" }));
    const accounts = await repository.findAccountsByCode(businessId, [CASH, SALES_REVENUE]);
    const id = (code: string) => accounts.find((a) => a.code === code)!.id;

    await expect(
      repository.insertEntry({
        businessId,
        occurredAt: entry.occurredAt,
        description: "duplicate",
        source: JournalSource.MANUAL,
        idempotencyKey: "pos:receipt:44",
        lines: [
          { accountId: id(CASH), side: EntrySide.DEBIT, amountPesewas: 1, memo: null },
          { accountId: id(SALES_REVENUE), side: EntrySide.CREDIT, amountPesewas: 1, memo: null },
        ],
      }),
    ).rejects.toBeInstanceOf(IdempotencyKeyTakenError);
  });

  it("settles concurrent posts of the same event to a single entry", async () => {
    const input = cashSale({ idempotencyKey: "paystack:charge.success:RACE" });
    const results = await Promise.all([1, 2, 3, 4].map(() => ledger.postEntry(input)));

    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.entry.id)).size).toBe(1);
    expect(await db.journalEntry.count({ where: { businessId } })).toBe(1);
  });

  it("writes nothing when a line violates a database constraint", async () => {
    const accounts = await repository.findAccountsByCode(businessId, [CASH, SALES_REVENUE]);
    const id = (code: string) => accounts.find((a) => a.code === code)!.id;

    // Bypass the service's validation to prove the transaction is all-or-nothing.
    await expect(
      repository.insertEntry({
        businessId,
        occurredAt: new Date(),
        description: "bad line",
        source: JournalSource.MANUAL,
        idempotencyKey: null,
        lines: [
          { accountId: id(CASH), side: EntrySide.DEBIT, amountPesewas: 100, memo: null },
          { accountId: id(SALES_REVENUE), side: EntrySide.CREDIT, amountPesewas: -100, memo: null },
        ],
      }),
    ).rejects.toThrow();
    expect(await db.journalEntry.count({ where: { businessId } })).toBe(0);
  });

  it("still rejects unbalanced entries before reaching the database", async () => {
    const unbalanced = cashSale({
      lines: [
        { accountCode: CASH, side: EntrySide.DEBIT, amountPesewas: 2_500 },
        { accountCode: SALES_REVENUE, side: EntrySide.CREDIT, amountPesewas: 2_400 },
      ],
    });
    await expect(ledger.postEntry(unbalanced)).rejects.toBeInstanceOf(UnbalancedEntryError);
    expect(await db.journalEntry.count({ where: { businessId } })).toBe(0);
  });
});
