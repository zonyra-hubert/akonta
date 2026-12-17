import { formatGhs } from "@akonta/ledger";
import type { CustomerListItem } from "@/lib/customers/customers";

/** The business's customers, how to reach them and what each still owes. */
export function CustomersList({ customers }: { customers: readonly CustomerListItem[] }) {
  if (customers.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-stone-300 px-5 py-8 text-center text-stone-600">
        No customers yet. Add the first one above.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white">
      {customers.map((customer) => (
        <li key={customer.id} className="flex items-center justify-between gap-4 px-5 py-4">
          <div className="min-w-0">
            <p className="truncate font-medium">{customer.name}</p>
            <p className="truncate text-sm text-stone-500">
              {[customer.email, customer.phone].filter(Boolean).join(" · ") || "No contact details"}
            </p>
          </div>
          {customer.owedPesewas > 0 && (
            <p className="shrink-0 text-sm font-medium tabular-nums">Owes {formatGhs(customer.owedPesewas)}</p>
          )}
        </li>
      ))}
    </ul>
  );
}
