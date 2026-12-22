import { InvoiceStatus, PaymentStatus } from "@akonta/db";
import { describe, expect, it } from "vitest";
import type { AgentDataSource } from "../data-source.js";
import { BUSINESS_A, BUSINESS_B, FIXTURE_NOW } from "./fixture.js";

/**
 * What every {@link AgentDataSource} must answer for the shared fixture. Run against the in-memory
 * source in unit tests and against PostgreSQL in the opt-in integration tests, so the tools'
 * unit tests can trust the fake.
 *
 * @param source Returns the data source with the fixture loaded; called inside each test.
 */
export function describeDataSourceContract(name: string, source: () => AgentDataSource): void {
  const range = (from: string, to: string | Date = FIXTURE_NOW) => ({
    from: new Date(from),
    to: typeof to === "string" ? new Date(to) : to,
  });
  const december = range("2026-12-01T00:00:00.000Z");

  describe(`${name}: revenue`, () => {
    it("nets sales and refunds within the range", async () => {
      expect(await source().revenue(BUSINESS_A, range("2026-12-18T00:00:00.000Z"))).toBe(3_000);
      expect(await source().revenue(BUSINESS_A, december)).toBe(33_000);
    });

    it("leaves out an entry at the very end of the range", async () => {
      expect(await source().revenue(BUSINESS_A, range("2026-12-01T00:00:00.000Z", "2026-12-15T10:00:00.000Z"))).toBe(0);
    });

    it("answers zero for an empty range", async () => {
      expect(await source().revenue(BUSINESS_A, range("2026-12-18T11:00:00.000Z", "2026-12-18T11:00:00.000Z"))).toBe(0);
    });

    it("counts only the business asked about", async () => {
      expect(await source().revenue(BUSINESS_B, december)).toBe(77_700);
      expect(await source().revenue("no-such-business", december)).toBe(0);
    });
  });

  describe(`${name}: listUnpaidInvoices`, () => {
    it("lists open invoices still owed something, soonest due first and undated last", async () => {
      const page = await source().listUnpaidInvoices(BUSINESS_A, { limit: 10 });
      expect(page.invoices.map((invoice) => invoice.number)).toEqual(["INV-0001", "INV-0002", "INV-0003"]);
      expect(page.totalCount).toBe(3);
      expect(page.totalDuePesewas).toBe(82_000);
    });

    it("describes each invoice", async () => {
      const [first, second] = (await source().listUnpaidInvoices(BUSINESS_A, { limit: 2 })).invoices;
      expect(first).toMatchObject({
        number: "INV-0001",
        customerName: "Ama Mensah",
        customerEmail: "ama@example.com",
        description: "Catering, office party",
        amountPesewas: 50_000,
        amountPaidPesewas: 0,
        issuedAt: new Date("2026-12-01T09:00:00.000Z"),
        dueDate: "2026-12-10",
      });
      expect(second).toMatchObject({ number: "INV-0002", amountPaidPesewas: 10_000, description: null });
    });

    it("totals every match even when it returns fewer", async () => {
      const page = await source().listUnpaidInvoices(BUSINESS_A, { limit: 1 });
      expect(page.invoices).toHaveLength(1);
      expect(page).toMatchObject({ totalCount: 3, totalDuePesewas: 82_000 });
    });

    it("finds a customer by part of their name or email, ignoring case", async () => {
      const byName = await source().listUnpaidInvoices(BUSINESS_A, { customer: "KOFI", limit: 10 });
      expect(byName.invoices.map((invoice) => invoice.number)).toEqual(["INV-0002"]);
      const byEmail = await source().listUnpaidInvoices(BUSINESS_A, { customer: "ama@ex", limit: 10 });
      expect(byEmail.invoices.map((invoice) => invoice.number)).toEqual(["INV-0001"]);
    });

    it("keeps only invoices due strictly before a date", async () => {
      const overdue = await source().listUnpaidInvoices(BUSINESS_A, { dueBefore: "2026-12-18", limit: 10 });
      expect(overdue.invoices.map((invoice) => invoice.number)).toEqual(["INV-0001"]);
      expect(overdue.totalDuePesewas).toBe(50_000);
      const onDueDate = await source().listUnpaidInvoices(BUSINESS_A, { dueBefore: "2026-12-10", limit: 10 });
      expect(onDueDate.totalCount).toBe(0);
    });

    it("answers an empty page when nothing matches", async () => {
      const page = await source().listUnpaidInvoices(BUSINESS_A, { customer: "nobody", limit: 10 });
      expect(page).toEqual({ invoices: [], totalCount: 0, totalDuePesewas: 0 });
    });

    it("never shows another business's invoices", async () => {
      const page = await source().listUnpaidInvoices(BUSINESS_B, { limit: 10 });
      expect(page.invoices.map((invoice) => invoice.amountPesewas)).toEqual([99_900]);
      expect(page.totalDuePesewas).toBe(99_900);
    });
  });

  describe(`${name}: findPayments`, () => {
    const references = async (query: Parameters<AgentDataSource["findPayments"]>[1], businessId = BUSINESS_A) =>
      (await source().findPayments(businessId, query)).payments.map((payment) => payment.reference);

    it("finds a payment by its exact reference within the business", async () => {
      const page = await source().findPayments(BUSINESS_A, { reference: "AKN-1001", limit: 5 });
      expect(page.totalCount).toBe(1);
      expect(page.payments[0]).toMatchObject({
        reference: "AKN-1001",
        status: PaymentStatus.SUCCESS,
        amountPesewas: 20_000,
        feesPesewas: 390,
        channel: "card",
        customerName: "Ama Mensah",
        payerEmail: "ama@example.com",
        invoiceNumber: "INV-0004",
        paidAt: new Date("2026-12-15T10:00:00.000Z"),
        createdAt: new Date("2026-12-15T09:58:00.000Z"),
      });
      expect(await references({ reference: "AKN-1001", limit: 5 }, BUSINESS_B)).toEqual(["AKN-1001"]);
      expect((await source().findPayments(BUSINESS_B, { reference: "AKN-1001", limit: 5 })).payments[0]?.amountPesewas).toBe(
        77_700,
      );
    });

    it("does not match part of a reference", async () => {
      expect(await references({ reference: "AKN-100", limit: 5 })).toEqual([]);
    });

    it("finds payers by customer name or payer email, newest first", async () => {
      expect(await references({ payer: "walkin", limit: 5 })).toEqual(["AKN-1004", "AKN-1005"]);
      expect(await references({ payer: "ama", limit: 5 })).toEqual(["AKN-1001"]);
      expect(await references({ payer: "ESI.OWUSU", limit: 5 })).toEqual(["AKN-1003"]);
      expect(await references({ payer: "Esi", limit: 5 })).toEqual(["AKN-1003"]);
    });

    it("filters by exact amount and by status", async () => {
      expect(await references({ amountPesewas: 10_000, limit: 5 })).toEqual(["AKN-1002", "AKN-1005"]);
      expect(await references({ status: PaymentStatus.SUCCESS, limit: 5 })).toEqual(["AKN-1002", "AKN-1001", "AKN-1005"]);
    });

    it("places payments in time by when they were paid, or started if never paid", async () => {
      expect(await references({ range: december, limit: 10 })).toEqual(["AKN-1003", "AKN-1002", "AKN-1001", "AKN-1004"]);
    });

    it("applies every filter together", async () => {
      expect(
        await references({ status: PaymentStatus.SUCCESS, amountPesewas: 10_000, range: december, limit: 5 }),
      ).toEqual(["AKN-1002"]);
    });

    it("counts every match even when it returns fewer", async () => {
      const page = await source().findPayments(BUSINESS_A, { limit: 2 });
      expect(page.payments.map((payment) => payment.reference)).toEqual(["AKN-1003", "AKN-1002"]);
      expect(page.totalCount).toBe(5);
    });

    it("reports what is not known yet as null", async () => {
      const page = await source().findPayments(BUSINESS_A, { reference: "AKN-1004", limit: 1 });
      expect(page.payments[0]).toMatchObject({ customerName: null, invoiceNumber: null, paidAt: null });
    });
  });

  describe(`${name}: findCustomers`, () => {
    const names = async (search: string, businessId = BUSINESS_A, limit = 10) =>
      (await source().findCustomers(businessId, { search, limit })).customers.map((customer) => customer.name);

    it("finds customers by part of their name or email, ignoring case, in name order", async () => {
      expect(await names("KOFI")).toEqual(["Kofi Boateng"]);
      expect(await names("@example.com")).toEqual(["Ama Mensah", "Kofi Boateng"]);
      expect(await names("o")).toEqual(["Ama Mensah", "Esi Owusu", "Kofi Boateng"]);
    });

    it("describes each customer", async () => {
      const page = await source().findCustomers(BUSINESS_A, { search: "esi", limit: 5 });
      expect(page.customers).toEqual([{ id: expect.any(String), name: "Esi Owusu", email: null }]);
      expect(page.totalCount).toBe(1);
    });

    it("counts every match even when it returns fewer", async () => {
      const page = await source().findCustomers(BUSINESS_A, { search: "o", limit: 1 });
      expect(page.customers.map((customer) => customer.name)).toEqual(["Ama Mensah"]);
      expect(page.totalCount).toBe(3);
    });

    it("never finds another business's customers", async () => {
      expect(await names("ama", BUSINESS_B)).toEqual(["Ama Mensah"]);
      expect(await names("kofi", BUSINESS_B)).toEqual([]);
      const [a] = (await source().findCustomers(BUSINESS_A, { search: "ama", limit: 1 })).customers;
      const [b] = (await source().findCustomers(BUSINESS_B, { search: "ama", limit: 1 })).customers;
      expect(a?.id).not.toBe(b?.id);
    });
  });

  describe(`${name}: findInvoice`, () => {
    it("finds an invoice by its exact number, in any status", async () => {
      expect(await source().findInvoice(BUSINESS_A, "INV-0002")).toEqual({
        id: expect.any(String),
        number: "INV-0002",
        status: InvoiceStatus.OPEN,
        customerName: "Kofi Boateng",
        customerEmail: "kofi@example.com",
        amountPesewas: 30_000,
        amountPaidPesewas: 10_000,
        dueDate: "2026-12-25",
      });
      expect((await source().findInvoice(BUSINESS_A, "INV-0004"))?.status).toBe(InvoiceStatus.PAID);
      expect((await source().findInvoice(BUSINESS_A, "INV-0003"))?.dueDate).toBeNull();
    });

    it("answers null for a number it does not have, or only part of one", async () => {
      expect(await source().findInvoice(BUSINESS_A, "INV-9999")).toBeNull();
      expect(await source().findInvoice(BUSINESS_A, "INV-000")).toBeNull();
    });

    it("never finds another business's invoice", async () => {
      const invoice = await source().findInvoice(BUSINESS_B, "INV-0001");
      expect(invoice?.amountPesewas).toBe(99_900);
      expect(await source().findInvoice(BUSINESS_B, "INV-0002")).toBeNull();
    });
  });
}
