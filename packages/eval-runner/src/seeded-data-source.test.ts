import { InvoiceStatus, PaymentStatus } from "@akonta/db";
import { beforeEach, describe, expect, it } from "vitest";
import { parseBooks } from "./books.js";
import { SeededAgentDataSource } from "./seeded-data-source.js";

const A = "biz-a";
const B = "biz-b";
const range = (from: string, to: string) => ({ from: new Date(from), to: new Date(to) });

const books = parseBooks({
  now: "2026-12-18T14:30:00.000Z",
  business: { id: A, name: "Shop A" },
  customers: [
    { key: "ama", businessId: A, name: "Ama Mensah", email: "ama@example.com" },
    { key: "kofi", businessId: A, name: "Kofi Boateng", email: null },
    { key: "ama-b", businessId: B, name: "Ama Mensah", email: "ama@example.com" },
  ],
  invoices: [
    invoice(A, "INV-0001", "ama", "OPEN", 50_000, 0, "2026-12-10"),
    invoice(A, "INV-0002", "kofi", "OPEN", 30_000, 10_000, "2026-12-25"),
    invoice(A, "INV-0003", "kofi", "OPEN", 12_000, 0, null),
    invoice(A, "INV-0004", "ama", "PAID", 20_000, 20_000, "2026-12-20"),
    invoice(A, "INV-0005", "kofi", "OPEN", 15_000, 15_000, "2026-12-08"),
    invoice(A, "INV-0006", "ama", "VOID", 8_000, 0, "2026-12-04"),
    invoice(B, "INV-0001", "ama-b", "OPEN", 99_900, 0, "2026-12-01"),
  ],
  payments: [
    payment(A, "AKN-1", "SUCCESS", 20_000, "ama", "2026-12-15T10:00:00.000Z"),
    payment(A, "AKN-2", "SUCCESS", 10_000, "kofi", "2026-12-17T08:00:00.000Z"),
    payment(A, "AKN-3", "PENDING", 12_000, null, null, "2026-12-18T09:00:00.000Z"),
    payment(B, "AKN-1", "SUCCESS", 77_700, "ama-b", "2026-12-18T10:00:00.000Z"),
  ],
  revenue: [
    { businessId: A, occurredAt: "2026-12-15T10:00:00.000Z", pesewas: 20_000, description: "AKN-1" },
    { businessId: A, occurredAt: "2026-12-18T00:00:00.000Z", pesewas: 5_000, description: "Cash sale" },
    { businessId: A, occurredAt: "2026-12-18T12:00:00.000Z", pesewas: -2_000, description: "Refund" },
    { businessId: B, occurredAt: "2026-12-18T10:00:00.000Z", pesewas: 77_700, description: "AKN-1" },
  ],
});

function invoice(
  businessId: string,
  number: string,
  customer: string,
  status: string,
  amountPesewas: number,
  amountPaidPesewas: number,
  dueDate: string | null,
) {
  const issuedAt = status === "DRAFT" ? null : "2026-12-01T09:00:00.000Z";
  return { businessId, number, customer, status, description: null, amountPesewas, amountPaidPesewas, issuedAt, dueDate, paidAt: null };
}

function payment(
  businessId: string,
  reference: string,
  status: string,
  amountPesewas: number,
  customer: string | null,
  paidAt: string | null,
  createdAt = paidAt,
) {
  return {
    businessId,
    reference,
    status,
    amountPesewas,
    feesPesewas: status === "SUCCESS" ? Math.round(amountPesewas * 0.0195) : 0,
    channel: null,
    customer,
    payerEmail: customer === null ? "walkin@example.com" : null,
    invoiceNumber: null,
    paidAt,
    createdAt,
  };
}

let data: SeededAgentDataSource;
beforeEach(() => {
  data = new SeededAgentDataSource(books);
});

describe("revenue", () => {
  it("nets sales and refunds in a half-open range, for one business only", async () => {
    expect(await data.revenue(A, range("2026-12-18T00:00:00.000Z", "2026-12-19T00:00:00.000Z"))).toBe(3_000);
    expect(await data.revenue(A, range("2026-12-01T00:00:00.000Z", "2026-12-18T00:00:00.000Z"))).toBe(20_000);
    expect(await data.revenue(B, range("2026-12-18T00:00:00.000Z", "2026-12-19T00:00:00.000Z"))).toBe(77_700);
  });
});

describe("listUnpaidInvoices", () => {
  it("lists open invoices still owed, soonest due first and undated last, with totals over every match", async () => {
    const page = await data.listUnpaidInvoices(A, { limit: 2 });
    expect(page.invoices.map((row) => row.number)).toEqual(["INV-0001", "INV-0002"]);
    expect(page.totalCount).toBe(3);
    expect(page.totalDuePesewas).toBe(50_000 + 20_000 + 12_000);
  });

  it("keeps only invoices due before a day, and only a customer's", async () => {
    const overdue = await data.listUnpaidInvoices(A, { dueBefore: "2026-12-18", limit: 10 });
    expect(overdue.invoices.map((row) => row.number)).toEqual(["INV-0001"]);
    const kofi = await data.listUnpaidInvoices(A, { customer: "KOFI", limit: 10 });
    expect(kofi.invoices.map((row) => row.number)).toEqual(["INV-0002", "INV-0003"]);
  });

  it("never returns another business's invoices", async () => {
    const page = await data.listUnpaidInvoices(A, { customer: "ama@example.com", limit: 10 });
    expect(page.invoices).toEqual([expect.objectContaining({ id: `${A}:INV-0001`, amountPesewas: 50_000 })]);
  });
});

describe("findPayments", () => {
  it("finds a reference within the business it is asked for", async () => {
    const a = await data.findPayments(A, { reference: "AKN-1", limit: 5 });
    const b = await data.findPayments(B, { reference: "AKN-1", limit: 5 });
    expect(a.payments.map((row) => row.amountPesewas)).toEqual([20_000]);
    expect(b.payments.map((row) => row.amountPesewas)).toEqual([77_700]);
  });

  it("filters by payer, status, amount and range, newest first", async () => {
    expect((await data.findPayments(A, { payer: "walkin", limit: 5 })).payments.map((row) => row.reference)).toEqual([
      "AKN-3",
    ]);
    expect((await data.findPayments(A, { status: PaymentStatus.SUCCESS, limit: 5 })).payments.map((row) => row.reference)).toEqual([
      "AKN-2",
      "AKN-1",
    ]);
    expect((await data.findPayments(A, { amountPesewas: 10_000, limit: 5 })).totalCount).toBe(1);
    const unpaidByStart = await data.findPayments(A, {
      range: range("2026-12-18T00:00:00.000Z", "2026-12-19T00:00:00.000Z"),
      limit: 5,
    });
    expect(unpaidByStart.payments.map((row) => row.reference)).toEqual(["AKN-3"]);
  });

  it("names the customer and reports fees as stored", async () => {
    const [found] = (await data.findPayments(A, { reference: "AKN-1", limit: 1 })).payments;
    expect(found).toMatchObject({ customerName: "Ama Mensah", feesPesewas: 390, paidAt: new Date("2026-12-15T10:00:00.000Z") });
  });
});

describe("findCustomers and findInvoice", () => {
  it("finds customers by part of a name or email in name order, in one business", async () => {
    const page = await data.findCustomers(A, { search: "a", limit: 10 });
    expect(page.customers.map((row) => row.name)).toEqual(["Ama Mensah", "Kofi Boateng"]);
    expect((await data.findCustomers(B, { search: "ama", limit: 10 })).customers).toEqual([
      { id: "ama-b", name: "Ama Mensah", email: "ama@example.com" },
    ]);
  });

  it("finds an invoice by exact number in any status, or null", async () => {
    expect(await data.findInvoice(A, "INV-0006")).toMatchObject({ status: InvoiceStatus.VOID, customerName: "Ama Mensah" });
    expect(await data.findInvoice(B, "INV-0001")).toMatchObject({ amountPesewas: 99_900 });
    expect(await data.findInvoice(A, "INV-9999")).toBeNull();
  });
});
