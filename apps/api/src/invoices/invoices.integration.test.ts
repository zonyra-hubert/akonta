/**
 * Runs customers, invoices, payment links and their settlement against real PostgreSQL: the
 * things fakes cannot prove, which here are mostly row locks, unique indexes and CHECKs.
 *
 * Skipped unless TEST_DATABASE_URL is set (see src/testing/database.ts).
 */
import {
  InvoiceStatus,
  PaymentStatus,
  createPrismaClient,
  defaultAccountsFor,
  type Prisma,
  type PrismaClient,
} from "@akonta/db";
import { PrismaLedgerRepository, createLedgerService } from "@akonta/ledger";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CustomerEmailTakenError, PrismaCustomerStore } from "../customers/customer-store.js";
import type { StartCheckout } from "../payments/start-checkout.js";
import { PrismaPostingStore } from "../posting/posting-store.js";
import { createProcessPaystackEvent, type ProcessPaystackEvent } from "../posting/process-paystack-event.js";
import { claimTestDatabase } from "../testing/database.js";
import { chargeSuccessEvent } from "../testing/webhooks.js";
import { PrismaPaystackEventStore } from "../webhooks/event-store.js";
import { createCreateInvoice, type CreateInvoice } from "./create-invoice.js";
import { PrismaInvoiceStore } from "./invoice-store.js";
import { createCreatePaymentLink, type CreatePaymentLink } from "./payment-link.js";

const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("invoices (PostgreSQL)", () => {
  let lock: pg.Client | undefined;
  let db: PrismaClient;
  let customers: PrismaCustomerStore;
  let createInvoice: CreateInvoice;
  let createPaymentLink: CreatePaymentLink;
  let processEvent: ProcessPaystackEvent;
  let checkouts = 0;
  let ama: string;
  let kofi: string;
  let customerId: string;

  beforeAll(async () => {
    lock = await claimTestDatabase(databaseUrl!);
    db = createPrismaClient(databaseUrl);
    customers = new PrismaCustomerStore(db);
    const invoices = new PrismaInvoiceStore(db);
    createInvoice = createCreateInvoice({ invoices });
    const startCheckout: StartCheckout = async () => {
      const reference = `akt-int-${++checkouts}`;
      return { reference, checkoutUrl: `https://checkout.paystack.com/${reference}`, accessCode: reference };
    };
    createPaymentLink = createCreatePaymentLink({
      invoices,
      startCheckout,
      callbackUrl: "http://localhost:3000/payment-complete",
    });
    processEvent = createProcessPaystackEvent({
      store: new PrismaPostingStore(db),
      ledger: createLedgerService(new PrismaLedgerRepository(db)),
    });
  }, 60_000);

  afterAll(async () => {
    await db?.$disconnect();
    await lock?.end();
  });

  beforeEach(async () => {
    // Fresh businesses per test; isolation between them is part of what is being tested.
    [ama, kofi] = await Promise.all([openBooks("Ama's Kitchen"), openBooks("Kofi Prints")]);
    ({ id: customerId } = await addCustomer(ama));
  });

  async function openBooks(name: string): Promise<string> {
    const { id } = await db.business.create({ data: { name } });
    await db.account.createMany({ data: defaultAccountsFor(id) });
    return id;
  }

  const addCustomer = (businessId: string, email: string | null = "esi@example.com") =>
    customers.create({ businessId, name: "Esi Owusu", email, phone: null });

  /** Stores Paystack's confirmation of a payment and runs the posting job for it. */
  async function confirm(businessId: string, reference: string, amount: number, delivery = 1) {
    const payload = chargeSuccessEvent({ id: `${reference}-${delivery}`, reference, amount, fees: 10 });
    const { event } = await new PrismaPaystackEventStore(db).record({
      businessId,
      eventType: payload.event,
      idempotencyKey: `${payload.event}:id:${payload.data.id}`,
      reference,
      rawBody: JSON.stringify(payload),
      payload: payload as Prisma.InputJsonValue,
    });
    return processEvent(event.id);
  }

  const readInvoice = (id: string) => db.invoice.findUniqueOrThrow({ where: { id } });

  describe("customers", () => {
    it("keeps an email to one customer per business, even in a race", async () => {
      const results = await Promise.allSettled([addCustomer(kofi), addCustomer(kofi), addCustomer(kofi)]);
      const refused = results.filter((result) => result.status === "rejected");
      expect(refused).toHaveLength(2);
      for (const { reason } of refused) expect(reason).toBeInstanceOf(CustomerEmailTakenError);
    });

    it("allows many customers without an email", async () => {
      await addCustomer(ama, null);
      await expect(addCustomer(ama, null)).resolves.toMatchObject({ email: null });
    });

    it("refuses an email that is not lower-case", async () => {
      await expect(addCustomer(ama, "Esi@Example.com")).rejects.toThrow(/customers_email_lowercase/);
    });
  });

  describe("numbering", () => {
    it("gives concurrent invoices consecutive numbers", async () => {
      const issued = await Promise.all(
        Array.from({ length: 12 }, () => createInvoice(ama, { customerId, amountPesewas: 100 })),
      );
      const expected = Array.from({ length: 12 }, (_, i) => `INV-${String(i + 1).padStart(4, "0")}`);
      expect(issued.map((invoice) => invoice.number).sort()).toEqual(expected);
    });

    it("uses up no number on a refused customer, and counts per business", async () => {
      const { id: kofisCustomer } = await addCustomer(kofi);
      await expect(createInvoice(ama, { customerId: kofisCustomer, amountPesewas: 100 })).rejects.toMatchObject({
        code: "CUSTOMER_NOT_FOUND",
      });
      expect((await createInvoice(ama, { customerId, amountPesewas: 100 })).number).toBe("INV-0001");
      expect((await createInvoice(kofi, { customerId: kofisCustomer, amountPesewas: 100 })).number).toBe("INV-0001");
    });

    it("stores the due date as the calendar date given", async () => {
      const { id } = await createInvoice(ama, { customerId, amountPesewas: 100, dueDate: "2026-12-31" });
      const [row] = await db.$queryRaw<{ due: string }[]>`SELECT due_date::text AS due FROM invoices WHERE id = ${id}`;
      expect(row?.due).toBe("2026-12-31");
    });
  });

  describe("payment links", () => {
    it("ends up with one link when several requests race", async () => {
      const { id } = await createInvoice(ama, { customerId, amountPesewas: 2_500 });
      const links = await Promise.all(Array.from({ length: 6 }, () => createPaymentLink(ama, id)));

      expect(new Set(links.map((link) => link.checkoutUrl)).size).toBe(1);
      expect(await db.payment.findMany({ where: { invoiceId: id } })).toEqual([
        expect.objectContaining({
          businessId: ama,
          customerId,
          reference: links[0]!.reference,
          amountPesewas: 2_500,
          payerEmail: "esi@example.com",
          status: PaymentStatus.PENDING,
        }),
      ]);
    });

    it("does not reach another business's invoice", async () => {
      const { id } = await createInvoice(ama, { customerId, amountPesewas: 2_500 });
      await expect(createPaymentLink(kofi, id)).rejects.toMatchObject({ code: "INVOICE_NOT_FOUND" });
    });
  });

  describe("settlement", () => {
    async function invoiceWithLink(amountPesewas = 2_500) {
      const invoice = await createInvoice(ama, { customerId, amountPesewas });
      return { id: invoice.id, link: await createPaymentLink(ama, invoice.id) };
    }

    it("marks the invoice PAID when its payment is confirmed, and closes it to new links", async () => {
      const { id, link } = await invoiceWithLink();

      expect(await confirm(ama, link.reference, 2_500)).toMatchObject({ kind: "posted", paymentId: link.paymentId });

      expect(await readInvoice(id)).toMatchObject({
        status: InvoiceStatus.PAID,
        amountPaidPesewas: 2_500,
        paidAt: new Date("2026-12-11T10:15:22.000Z"),
      });
      await expect(createPaymentLink(ama, id)).rejects.toMatchObject({ code: "INVOICE_NOT_PAYABLE" });
    });

    it("credits the invoice once when confirmations race", async () => {
      const { id, link } = await invoiceWithLink();
      await Promise.all([1, 2, 3, 4].map((delivery) => confirm(ama, link.reference, 2_500, delivery)));

      expect((await readInvoice(id)).amountPaidPesewas).toBe(2_500);
      expect(await db.journalEntry.count({ where: { businessId: ama } })).toBe(1);
    });

    it("counts two different payments for one invoice that land together", async () => {
      const { id } = await createInvoice(ama, { customerId, amountPesewas: 5_000 });
      const references = [`akt-part-a-${id}`, `akt-part-b-${id}`];
      await db.payment.createMany({
        data: references.map((reference) => ({ businessId: ama, invoiceId: id, reference, amountPesewas: 2_500 })),
      });

      await Promise.all(references.map((reference) => confirm(ama, reference, 2_500)));

      expect(await readInvoice(id)).toMatchObject({ status: InvoiceStatus.PAID, amountPaidPesewas: 5_000 });
    });

    it("does not let one business's webhook settle another's invoice", async () => {
      const { id, link } = await invoiceWithLink();
      await confirm(kofi, link.reference, 2_500);
      expect(await readInvoice(id)).toMatchObject({ status: InvoiceStatus.OPEN, amountPaidPesewas: 0 });
    });

    it("cannot store a PAID invoice that is not covered", async () => {
      const { id } = await invoiceWithLink();
      await expect(
        db.invoice.update({ where: { id }, data: { status: InvoiceStatus.PAID, paidAt: new Date() } }),
      ).rejects.toThrow(/invoices_paid_in_full/);
    });
  });
});
