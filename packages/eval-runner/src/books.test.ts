import { describe, expect, it } from "vitest";
import { InvalidBooksError, parseBooks } from "./books.js";

const valid = () => ({

  now: "2026-12-18T14:30:00.000Z",
  business: { id: "biz", name: "Test Shop" },
  customers: [{ key: "ama", businessId: "biz", name: "Ama Mensah", email: "ama@example.com" as string | null }],
  invoices: [
    {
      businessId: "biz",
      number: "INV-0001",
      customer: "ama",
      status: "OPEN",
      description: null,
      amountPesewas: 50_000,
      amountPaidPesewas: 0,
      issuedAt: "2026-12-01T09:00:00.000Z",
      dueDate: "2026-12-10",
      paidAt: null,
    },
  ],
  payments: [
    {
      businessId: "biz",
      reference: "AKN-1",
      status: "SUCCESS",
      amountPesewas: 10_000,
      feesPesewas: 195,
      channel: "mobile_money",
      customer: "ama",
      payerEmail: "ama@example.com",
      invoiceNumber: "INV-0001",
      paidAt: "2026-12-17T08:00:00.000Z",
      createdAt: "2026-12-17T07:59:00.000Z",
    },
  ],
  revenue: [{ businessId: "biz", occurredAt: "2026-12-17T08:00:00.000Z", pesewas: 10_000, description: "AKN-1" }],
});

function issuesOf(json: unknown): readonly string[] {
  try {
    parseBooks(json);
  } catch (error) {
    if (error instanceof InvalidBooksError) return error.issues;
    throw error;
  }
  throw new Error("expected the books to be rejected");
}

describe("parseBooks", () => {
  it("turns timestamps into Dates and keeps calendar days as text", () => {
    const books = parseBooks(valid());
    expect(books.now).toEqual(new Date("2026-12-18T14:30:00.000Z"));
    expect(books.invoices[0]?.issuedAt).toEqual(new Date("2026-12-01T09:00:00.000Z"));
    expect(books.invoices[0]?.dueDate).toBe("2026-12-10");
    expect(books.payments[0]?.paidAt).toEqual(new Date("2026-12-17T08:00:00.000Z"));
  });

  it("rejects fractions of a pesewa and unknown statuses", () => {
    const json = valid();
    json.invoices[0]!.amountPesewas = 100.5;
    json.payments[0]!.status = "PAID";
    expect(issuesOf(json)).toEqual([
      expect.stringContaining("invoices.0.amountPesewas"),
      expect.stringContaining("payments.0.status"),
    ]);
  });

  it("rejects an invoice paid more than it is for", () => {
    const json = valid();
    json.invoices[0]!.amountPaidPesewas = 60_000;
    expect(issuesOf(json)).toEqual(["invoices.0.amountPaidPesewas: cannot have more paid than invoiced"]);
  });

  it("rejects fees that swallow the payment and zero revenue lines", () => {
    const json = valid();
    json.payments[0]!.feesPesewas = 10_000;
    json.revenue[0]!.pesewas = 0;
    expect(issuesOf(json)).toEqual([
      "payments.0.feesPesewas: fees must be less than the amount",
      "revenue.0.pesewas: must not be zero",
    ]);
  });

  it("rejects fields it does not know, so a typo is not silently ignored", () => {
    const json = { ...valid(), extra: true };
    expect(issuesOf(json)).toEqual([expect.stringContaining("extra")]);
  });

  it("rejects references to customers and invoices that do not exist in the same business", () => {
    const json = valid();
    json.customers.push({ key: "kofi", businessId: "other", name: "Kofi", email: null });
    json.invoices[0]!.customer = "kofi";
    json.payments[0]!.invoiceNumber = "INV-0009";
    expect(issuesOf(json)).toEqual([
      'invoices.0.customer: no customer "kofi" in biz',
      "payments.0.invoiceNumber: no invoice INV-0009 in biz",
    ]);
  });

  it("rejects duplicate customer keys, invoice numbers and references", () => {
    const json = valid();
    json.customers.push({ ...json.customers[0]! });
    json.invoices.push({ ...json.invoices[0]! });
    json.payments.push({ ...json.payments[0]! });
    expect(issuesOf(json)).toEqual([
      'customers.1.key: "ama" is used twice',
      "invoices.1.number: INV-0001 is used twice",
      "payments.1.reference: AKN-1 is used twice",
    ]);
  });

  it("allows the same invoice number in two businesses", () => {
    const json = valid();
    json.customers.push({ key: "ama-2", businessId: "other", name: "Ama", email: null });
    json.invoices.push({ ...json.invoices[0]!, businessId: "other", customer: "ama-2" });
    expect(() => parseBooks(json)).not.toThrow();
  });
});
