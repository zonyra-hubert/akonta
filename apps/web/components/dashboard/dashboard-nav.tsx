import Link from "next/link";
import { ROUTES } from "@/lib/auth/routes";

const TABS = [
  { id: "home", label: "Home", href: ROUTES.dashboard },
  { id: "invoices", label: "Invoices", href: ROUTES.invoices },
  { id: "customers", label: "Customers", href: ROUTES.customers },
  { id: "chat", label: "Ask", href: ROUTES.chat },
] as const;

export type DashboardTab = (typeof TABS)[number]["id"];

/** Links between the dashboard's pages; the current one is marked for screen readers too. */
export function DashboardNav({ current }: { current: DashboardTab }) {
  return (
    <nav aria-label="Dashboard">
      <ul className="flex gap-6 border-b border-stone-200">
        {TABS.map(({ id, label, href }) => (
          <li key={id}>
            <Link
              href={href}
              aria-current={id === current ? "page" : undefined}
              className="-mb-px block border-b-2 border-transparent pb-2.5 text-sm font-medium text-stone-600 transition hover:text-stone-900 aria-[current=page]:border-emerald-700 aria-[current=page]:text-emerald-800"
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
