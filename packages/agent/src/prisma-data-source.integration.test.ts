/**
 * Runs the shared AgentDataSource contract against PostgreSQL, proving the Prisma queries answer
 * exactly as the in-memory source the tool tests rely on. The fixture is written as real rows,
 * and its revenue as balanced entries posted through the ledger service.
 *
 * Skipped unless TEST_DATABASE_URL is set. That database's `public` schema is DROPPED and rebuilt
 * from the migrations on every run, so never point it at real data.
 */
import {
  EntrySide,
  JournalSource,
  SYSTEM_ACCOUNT_CODES,
  createPrismaClient,
  defaultAccountsFor,
  type PrismaClient,
} from "@akonta/db";
import { PrismaLedgerRepository, createLedgerService } from "@akonta/ledger";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaAgentDataSource } from "./prisma-data-source.js";
import { describeDataSourceContract } from "./testing/data-source-contract.js";
import { claimTestDatabase } from "./testing/database.js";
import { BUSINESS_A, BUSINESS_B, FIXTURE, FIXTURE_NOW, type Fixture } from "./testing/fixture.js";
import { createToolbox } from "./toolbox.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const { CASH, SALES_REVENUE } = SYSTEM_ACCOUNT_CODES;

/** Writes the fixture as the app would have: businesses, charts of accounts, rows and entries. */
async function seed(db: PrismaClient, fixture: Fixture): Promise<void> {
  for (const [id, name] of [
    [BUSINESS_A, "Ama's Kitchen"],
    [BUSINESS_B, "Kofi's Fabrics"],
  ] as const) {
    await db.business.create({ data: { id, name } });
    await db.account.createMany({ data: defaultAccountsFor(id) });
  }

  const customerIds = new Map<string, string>();
  for (const { key, businessId, name, email } of fixture.customers) {
    const { id } = await db.customer.create({ data: { businessId, name, email } });
    customerIds.set(key, id);
  }
  const customerId = (key: string) => customerIds.get(key)!;

  const invoiceIds = new Map<string, string>();
  for (const { customer, dueDate, ...invoice } of fixture.invoices) {
    const { id } = await db.invoice.create({
      data: {
        ...invoice,
        customerId: customerId(customer),
        dueDate: dueDate === null ? null : new Date(`${dueDate}T00:00:00.000Z`),
      },
    });
    invoiceIds.set(`${invoice.businessId}:${invoice.number}`, id);
  }

  for (const { customer, invoiceNumber, ...payment } of fixture.payments) {
    await db.payment.create({
      data: {
        ...payment,
        customerId: customer === null ? null : customerId(customer),
        invoiceId: invoiceNumber === null ? null : invoiceIds.get(`${payment.businessId}:${invoiceNumber}`)!,
      },
    });
  }

  const ledger = createLedgerService(new PrismaLedgerRepository(db));
  for (const { businessId, occurredAt, pesewas, description } of fixture.revenue) {
    // A sale credits revenue; a refund debits it back.
    const [revenueSide, cashSide] = pesewas > 0 ? [EntrySide.CREDIT, EntrySide.DEBIT] : [EntrySide.DEBIT, EntrySide.CREDIT];
    const amountPesewas = Math.abs(pesewas);
    await ledger.postEntry({
      businessId,
      occurredAt,
      description,
      source: JournalSource.MANUAL,
      lines: [
        { accountCode: CASH, side: cashSide, amountPesewas },
        { accountCode: SALES_REVENUE, side: revenueSide, amountPesewas },
      ],
    });
  }
}

describe.skipIf(!databaseUrl)("PrismaAgentDataSource (PostgreSQL)", () => {
  let lock: pg.Client | undefined;
  let db: PrismaClient;
  let source: PrismaAgentDataSource;

  beforeAll(async () => {
    lock = await claimTestDatabase(databaseUrl!);
    db = createPrismaClient(databaseUrl);
    await seed(db, FIXTURE);
    source = new PrismaAgentDataSource(db);
  }, 60_000);

  afterAll(async () => {
    await db?.$disconnect();
    await lock?.end();
  });

  describeDataSourceContract("PrismaAgentDataSource", () => source);

  it("answers the tools end to end from the database", async () => {
    const toolbox = createToolbox();
    const context = { businessId: BUSINESS_A, now: FIXTURE_NOW, data: source };

    const revenue = await toolbox.run("get_revenue", { period: "this_month" }, context);
    expect(revenue).toMatchObject({ ok: true, output: { revenue: { pesewas: 33_000, formatted: "GHS 330.00" } } });

    const owed = await toolbox.run("list_unpaid_invoices", { overdue_only: true }, context);
    expect(owed).toMatchObject({ ok: true, output: { total_count: 1, total_due: { formatted: "GHS 500.00" } } });

    const payment = await toolbox.run("find_payment", { payer: "kofi", status: "success" }, context);
    expect(payment).toMatchObject({ ok: true, output: { payments: [{ reference: "AKN-1002", net: { pesewas: 9_805 } }] } });
  });
});
