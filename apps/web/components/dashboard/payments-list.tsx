import { formatGhs } from "@akonta/ledger";
import { formatRecent } from "@/lib/dates";
import type { RecentPayment } from "@/lib/payments/recent-payments";
import { PaymentStatusBadge } from "./payment-status-badge";

/** The latest payments, newest first: who paid, how, when, how much and whether it went through. */
export function PaymentsList({ payments, now }: { payments: readonly RecentPayment[]; now: Date }) {
  if (payments.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-stone-300 px-5 py-8 text-center text-stone-600">
        No payments yet. They will show up here as soon as someone starts a Paystack checkout.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white">
      {payments.map((payment) => (
        <li key={payment.id} className="flex items-center justify-between gap-4 px-5 py-4">
          {/* min-w-0 lets a long email truncate instead of pushing the amount off the screen. */}
          <div className="min-w-0">
            <p className="truncate font-medium">{payment.payer ?? "Unknown payer"}</p>
            <p className="text-sm text-stone-500">
              <time dateTime={payment.at.toISOString()}>{formatRecent(payment.at, now)}</time>
              {payment.channel && ` · ${payment.channel}`}
            </p>
            <p className="truncate font-mono text-xs text-stone-500">{payment.reference}</p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <p className="font-medium tabular-nums">{formatGhs(payment.amountPesewas)}</p>
            <PaymentStatusBadge status={payment.status} />
          </div>
        </li>
      ))}
    </ul>
  );
}
