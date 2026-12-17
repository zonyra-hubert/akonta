import { formatGhs } from "@akonta/ledger";
import Link from "next/link";
import { invoicePath } from "@/lib/auth/routes";
import { formatCalendarDate } from "@/lib/dates";
import type { InvoiceListItem, Outstanding } from "@/lib/invoices/invoices";
import { invoiceState } from "@/lib/invoices/status";
import { InvoiceStateBadge } from "./invoice-state-badge";

/** The latest invoices, newest first: who for, how much, when due and whether it is paid. */
export function InvoicesList({ invoices, now }: { invoices: readonly InvoiceListItem[]; now: Date }) {
  if (invoices.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-stone-300 px-5 py-8 text-center text-stone-600">
        No invoices yet. Send your first one and Akonta marks it paid when the money arrives.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white">
      {invoices.map((invoice) => (
        <li key={invoice.id}>
          <Link
            href={invoicePath(invoice.id)}
            className="flex items-center justify-between gap-4 px-5 py-4 transition hover:bg-stone-50"
          >
            <div className="min-w-0">
              <p className="truncate font-medium">{invoice.customerName}</p>
              <p className="text-sm text-stone-500">
                {invoice.number}
                {invoice.dueDate && ` · due ${formatCalendarDate(invoice.dueDate)}`}
              </p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <p className="font-medium tabular-nums">{formatGhs(invoice.amountPesewas)}</p>
              <InvoiceStateBadge state={invoiceState(invoice, now)} />
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** "You are owed GHS 450.00 on 2 invoices." */
export function OutstandingSummary({ outstanding }: { outstanding: Outstanding }) {
  const { invoiceCount, owedPesewas } = outstanding;
  if (invoiceCount === 0) return <p className="text-stone-600">Nobody owes you on an invoice.</p>;
  return (
    <p className="text-stone-600">
      You are owed <strong className="font-semibold text-stone-900">{formatGhs(owedPesewas)}</strong> on{" "}
      {invoiceCount} {invoiceCount === 1 ? "invoice" : "invoices"}.
    </p>
  );
}
