import { InvoiceStatus } from "@akonta/db";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { InvoiceListItem } from "@/lib/invoices/invoices";
import { InvoicesList, OutstandingSummary } from "./invoices-list";

const NOW = new Date("2026-12-17T14:00:00.000Z");

function render(...invoices: Partial<InvoiceListItem>[]): string {
  const rows = invoices.map((invoice, index) => ({
    id: `inv_${index}`,
    number: "INV-0001",
    status: InvoiceStatus.OPEN,
    customerName: "Esi Owusu",
    amountPesewas: 45_000,
    dueDate: "2026-12-31",
    ...invoice,
  }));
  return renderToStaticMarkup(<InvoicesList invoices={rows} now={NOW} />);
}

describe("InvoicesList", () => {
  it("shows who owes what by when, and links to the invoice", () => {
    const html = render({});
    for (const part of ["Esi Owusu", "INV-0001 · due 31 Dec 2026", "GHS 450.00", "Unpaid"]) {
      expect(html).toContain(part);
    }
    expect(html).toContain('href="/dashboard/invoices/inv_0"');
  });

  it("flags unpaid invoices past their due date, and only those", () => {
    expect(render({ dueDate: "2026-12-16" })).toContain("Overdue");
    const paid = render({ dueDate: "2026-12-16", status: InvoiceStatus.PAID });
    expect(paid).toContain("Paid");
    expect(paid).not.toContain("Overdue");
  });

  it("leaves the due date out when there is none", () => {
    expect(render({ dueDate: null })).not.toContain("due ");
  });

  it("escapes customer names", () => {
    expect(render({ customerName: "<img src=x>" })).not.toContain("<img");
  });

  it("explains an empty list", () => {
    expect(render()).toContain("No invoices yet");
  });
});

describe("OutstandingSummary", () => {
  const summary = (invoiceCount: number, owedPesewas: number) =>
    renderToStaticMarkup(<OutstandingSummary outstanding={{ invoiceCount, owedPesewas }} />).replace(/<[^>]+>/g, "");

  it("says how much is owed, on how many invoices", () => {
    expect(summary(1, 2_500)).toBe("You are owed GHS 25.00 on 1 invoice.");
    expect(summary(3, 45_000)).toBe("You are owed GHS 450.00 on 3 invoices.");
    expect(summary(0, 0)).toBe("Nobody owes you on an invoice.");
  });
});
