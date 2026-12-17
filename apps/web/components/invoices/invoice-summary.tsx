import { formatGhs } from "@akonta/ledger";
import type { ReactNode } from "react";
import { formatCalendarDate, formatDateTime } from "@/lib/dates";
import type { InvoiceDetails } from "@/lib/invoices/invoices";
import { invoiceState } from "@/lib/invoices/status";
import { InvoiceStateBadge } from "./invoice-state-badge";

/** The facts of one invoice: how much, who for, when due and what has been paid. */
export function InvoiceSummary({ invoice, now }: { invoice: InvoiceDetails; now: Date }) {
  return (
    <section aria-label="Invoice" className="rounded-xl border border-stone-200 bg-white p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-3xl font-semibold tabular-nums">{formatGhs(invoice.amountPesewas)}</p>
        <InvoiceStateBadge state={invoiceState(invoice, now)} />
      </div>
      {invoice.description && <p className="mt-2 text-stone-700">{invoice.description}</p>}
      <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
        <Fact label="Customer">{invoice.customerName}</Fact>
        {invoice.issuedAt && <Fact label="Issued">{formatDateTime(invoice.issuedAt)}</Fact>}
        {invoice.dueDate && <Fact label="Due">{formatCalendarDate(invoice.dueDate)}</Fact>}
        {invoice.amountPaidPesewas > 0 && <Fact label="Received">{formatGhs(invoice.amountPaidPesewas)}</Fact>}
        {invoice.paidAt && <Fact label="Paid">{formatDateTime(invoice.paidAt)}</Fact>}
      </dl>
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-stone-500">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}
