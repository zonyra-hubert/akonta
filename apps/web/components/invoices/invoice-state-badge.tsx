import type { InvoiceState } from "@/lib/invoices/status";

const STYLES: Readonly<Record<InvoiceState, { readonly label: string; readonly className: string }>> = {
  draft: { label: "Draft", className: "bg-stone-100 text-stone-700" },
  open: { label: "Unpaid", className: "bg-amber-100 text-amber-800" },
  overdue: { label: "Overdue", className: "bg-red-100 text-red-800" },
  paid: { label: "Paid", className: "bg-emerald-100 text-emerald-800" },
  void: { label: "Void", className: "bg-stone-100 text-stone-700" },
};

/** Where an invoice stands, in the owner's words ("Unpaid", not "OPEN"). */
export function InvoiceStateBadge({ state }: { state: InvoiceState }) {
  const { label, className } = STYLES[state];
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${className}`}>{label}</span>;
}
