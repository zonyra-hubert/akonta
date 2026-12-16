import type { PaymentStatus } from "@akonta/db";

const STATUS_STYLES: Readonly<Record<PaymentStatus, { readonly label: string; readonly className: string }>> = {
  SUCCESS: { label: "Paid", className: "bg-emerald-100 text-emerald-800" },
  PENDING: { label: "Pending", className: "bg-amber-100 text-amber-800" },
  FAILED: { label: "Failed", className: "bg-red-100 text-red-800" },
  ABANDONED: { label: "Abandoned", className: "bg-stone-100 text-stone-700" },
  REVERSED: { label: "Reversed", className: "bg-red-100 text-red-800" },
};

/** A payment's status in the owner's words ("Paid", not "SUCCESS"). */
export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  const { label, className } = STATUS_STYLES[status];
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${className}`}>{label}</span>;
}
