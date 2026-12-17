import { getPrisma } from "@akonta/db";
import type { Metadata } from "next";
import Link from "next/link";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { NewInvoiceForm } from "@/components/invoices/new-invoice-form";
import { ROUTES } from "@/lib/auth/routes";
import { requireBusinessUser } from "@/lib/auth/session";
import { listCustomerChoices } from "@/lib/customers/customers";

export const metadata: Metadata = { title: "New invoice · Akonta" };

export default async function NewInvoicePage() {
  const { businessId } = await requireBusinessUser();
  const customers = await listCustomerChoices(getPrisma(), businessId);
  return (
    <DashboardShell title="New invoice" current="invoices">
      {customers.length > 0 ? (
        <NewInvoiceForm customers={customers} />
      ) : (
        <p className="rounded-xl border border-dashed border-stone-300 px-5 py-8 text-center text-stone-600">
          An invoice needs someone to send it to.{" "}
          <Link href={ROUTES.customers} className="font-medium text-emerald-800 underline underline-offset-2">
            Add your first customer
          </Link>
          .
        </p>
      )}
    </DashboardShell>
  );
}
