/**
 * Runs the customer and invoice pages' reads against real PostgreSQL, side by side on two
 * businesses.
 *
 * Skipped unless TEST_DATABASE_URL is set. That database's `public` schema is DROPPED and
 * rebuilt from the migrations on every run, so never point it at real data.
 */
import { InvoiceStatus, PaymentStatus, createPrismaClient, type Prisma, type PrismaClient } from "@akonta/db";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listCustomerChoices, listCustomers } from "@/lib/customers/customers";
import { claimTestDatabase } from "@/lib/testing/database";
import { findInvoice, listInvoices, loadOutstanding } from "./invoices";

const databaseUrl = process.env.TEST_DATABASE_URL;
const ISSUED = new Date("2026-12-10T09:00:00.000Z");

describe.skipIf(!databaseUrl)("customer and invoice reads (PostgreSQL)", () => {
  let lock: pg.Client | undefined;
  let db: PrismaClient;
  let ama: string;
  let kofi: string;
  let esi: string;

  beforeAll(async () => {
    lock = await claimTestDatabase(databaseUrl!);
    db = createPrismaClient(databaseUrl);
  }, 60_000);

  afterAll(async () => {
    await db?.$disconnect();
    await lock?.end();
  });

  beforeEach(async () => {
    ({ id: ama } = await db.business.create({ data: { name: "Ama's Kitchen" } }));
    ({ id: kofi } = await db.business.create({ data: { name: "Kofi Prints" } }));
    ({ id: esi } = await db.customer.create({ data: { businessId: ama, name: "Esi", email: "esi@example.com" } }));
  });

  function addInvoice(number: string, extra: Partial<Prisma.InvoiceUncheckedCreateInput> = {}) {
    return db.invoice.create({
      data: {
        businessId: ama,
        customerId: esi,
        number,
        status: InvoiceStatus.OPEN,
        amountPesewas: 1_000,
        issuedAt: ISSUED,
        ...extra,
      },
    });
  }

  const paid = { status: InvoiceStatus.PAID, amountPaidPesewas: 1_000, paidAt: ISSUED };

  it("lists invoices newest first, up to the limit", async () => {
    await addInvoice("INV-0001", { createdAt: new Date("2026-12-01T00:00:00Z") });
    await addInvoice("INV-0002", { createdAt: new Date("2026-12-02T00:00:00Z"), dueDate: new Date("2026-12-31") });

    expect(await listInvoices(db, ama)).toEqual([
      expect.objectContaining({ number: "INV-0002", customerName: "Esi", dueDate: "2026-12-31" }),
      expect.objectContaining({ number: "INV-0001", dueDate: null }),
    ]);
    expect(await listInvoices(db, ama, 1)).toHaveLength(1);
    expect(await listInvoices(db, kofi)).toEqual([]);
  });

  it("finds an invoice only for the business that issued it", async () => {
    const { id } = await addInvoice("INV-0001", { description: "Catering" });
    expect(await findInvoice(db, ama, id)).toMatchObject({
      number: "INV-0001",
      customerEmail: "esi@example.com",
      description: "Catering",
      paymentUrl: null,
    });
    expect(await findInvoice(db, kofi, id)).toBeNull();
    expect(await findInvoice(db, ama, "inv_missing")).toBeNull();
  });

  it("shows the payment link only while there is something to pay", async () => {
    const checkoutUrl = "https://checkout.paystack.com/abc";
    const open = await addInvoice("INV-0001");
    const settled = await addInvoice("INV-0002", paid);
    const link = { businessId: ama, amountPesewas: 1_000, checkoutUrl };
    await db.payment.createMany({
      data: [
        { ...link, reference: "akt-0", invoiceId: open.id, status: PaymentStatus.ABANDONED, checkoutUrl: `${checkoutUrl}-old` },
        { ...link, reference: "akt-1", invoiceId: open.id },
        { ...link, reference: "akt-2", invoiceId: settled.id },
      ],
    });
    expect((await findInvoice(db, ama, open.id))?.paymentUrl).toBe(checkoutUrl);
    expect((await findInvoice(db, ama, settled.id))?.paymentUrl).toBeNull();
  });

  it("adds up what is owed on open invoices, less part payments", async () => {
    await addInvoice("INV-0001", { amountPaidPesewas: 400 });
    await addInvoice("INV-0002");
    await addInvoice("INV-0003", paid);
    await addInvoice("INV-0004", { status: InvoiceStatus.VOID });

    expect(await loadOutstanding(db, ama)).toEqual({ invoiceCount: 2, owedPesewas: 1_600 });
    expect(await loadOutstanding(db, kofi)).toEqual({ invoiceCount: 0, owedPesewas: 0 });
  });

  it("lists customers by name with what each owes", async () => {
    await db.customer.create({ data: { businessId: ama, name: "Abena" } });
    await db.customer.create({ data: { businessId: kofi, name: "Not hers" } });
    await addInvoice("INV-0001");
    await addInvoice("INV-0002", paid);

    const customers = await listCustomers(db, ama);
    expect(customers.map(({ name, owedPesewas }) => [name, owedPesewas])).toEqual([
      ["Abena", 0],
      ["Esi", 1_000],
    ]);
    expect((await listCustomerChoices(db, ama)).map(({ name }) => name)).toEqual(["Abena", "Esi"]);
  });
});
