import { getPrisma } from "@akonta/db";
import type { Metadata } from "next";
import Link from "next/link";
import { DashboardSection } from "@/components/dashboard/dashboard-section";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { InvoicesList, OutstandingSummary } from "@/components/invoices/invoices-list";
import { ROUTES } from "@/lib/auth/routes";
import { requireBusinessUser } from "@/lib/auth/session";
import { INVOICE_LIST_LIMIT, listInvoices, loadOutstanding } from "@/lib/invoices/invoices";

export const metadata: Metadata = { title: "Invoices · Akonta" };

export default async function InvoicesPage() {
  const { businessId } = await requireBusinessUser();
  return (
    <DashboardShell title="Invoices" current="invoices">
      <Link
        href={ROUTES.newInvoice}
        className="self-start rounded-lg bg-emerald-700 px-4 py-2.5 font-medium text-white transition hover:bg-emerald-800"
      >
        New invoice
      </Link>
      <DashboardSection id="invoices" title="Your invoices" loadingLabel="Loading your invoices…">
        <InvoicesSection businessId={businessId} />
      </DashboardSection>
    </DashboardShell>
  );
}

async function InvoicesSection({ businessId }: { businessId: string }) {
  const db = getPrisma();
  const [outstanding, invoices] = await Promise.all([
    loadOutstanding(db, businessId),
    listInvoices(db, businessId),
  ]);
  return (
    <>
      <OutstandingSummary outstanding={outstanding} />
      <InvoicesList invoices={invoices} now={new Date()} />
      {invoices.length === INVOICE_LIST_LIMIT && (
        <p className="text-sm text-stone-500">Showing the latest {INVOICE_LIST_LIMIT} invoices.</p>
      )}
    </>
  );
}
