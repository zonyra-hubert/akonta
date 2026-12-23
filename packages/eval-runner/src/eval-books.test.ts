import { PaymentStatus } from "@akonta/db";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadBooks, type Books } from "./books.js";

/**
 * The books the eval cases are written against. The expected answers in evals/cases assume these
 * stay internally consistent: what an invoice says was paid is what its payments brought in, and
 * every successful payment is in revenue. If one of these fails, fix the books, not the test.
 */
const BOOKS_PATH = fileURLToPath(new URL("../../../evals/fixtures/books.json", import.meta.url));

const books: Books = await loadBooks(BOOKS_PATH);
const own = <T extends { businessId: string }>(rows: readonly T[]) =>
  rows.filter((row) => row.businessId === books.business.id);

describe("evals/fixtures/books.json", () => {
  it("is asked on a fixed Friday afternoon in Accra", () => {
    expect(books.now.toISOString()).toBe("2026-12-18T14:30:00.000Z");
    expect(books.now.getUTCDay()).toBe(5);
  });

  it("credits each invoice with exactly what its successful payments brought in", () => {
    for (const invoice of own(books.invoices)) {
      const paid = own(books.payments)
        .filter((payment) => payment.invoiceNumber === invoice.number && payment.status === PaymentStatus.SUCCESS)
        .reduce((total, payment) => total + payment.amountPesewas, 0);
      expect(paid, invoice.number).toBe(invoice.amountPaidPesewas);
    }
  });

  it("books every successful payment as revenue when it was paid, at its full amount", () => {
    for (const payment of books.payments.filter((row) => row.status === PaymentStatus.SUCCESS)) {
      const line = books.revenue.find(
        (row) => row.businessId === payment.businessId && row.description === `Paystack ${payment.reference}`,
      );
      expect(line, payment.reference).toMatchObject({ pesewas: payment.amountPesewas, occurredAt: payment.paidAt });
    }
  });

  it("never dates anything after the moment questions are asked", () => {
    const instants = [
      ...books.revenue.map((row) => row.occurredAt),
      ...books.payments.flatMap((row) => [row.createdAt, row.paidAt]),
      ...books.invoices.flatMap((row) => [row.issuedAt, row.paidAt]),
    ].filter((instant): instant is Date => instant !== null);
    expect(instants.filter((instant) => instant > books.now)).toEqual([]);
  });

  it("includes another business sharing a customer name and a reference, to catch leaks", () => {
    const others = books.payments.filter((row) => row.businessId !== books.business.id);
    expect(others.map((row) => row.reference)).toContain("AKN-2004");
    expect(own(books.payments).map((row) => row.reference)).toContain("AKN-2004");
  });
});
