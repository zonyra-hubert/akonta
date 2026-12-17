import { getPrisma } from "@akonta/db";
import type { Metadata } from "next";
import { AddCustomerForm } from "@/components/customers/add-customer-form";
import { CustomersList } from "@/components/customers/customers-list";
import { DashboardSection } from "@/components/dashboard/dashboard-section";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { requireBusinessUser } from "@/lib/auth/session";
import { listCustomers } from "@/lib/customers/customers";

export const metadata: Metadata = { title: "Customers · Akonta" };

export default async function CustomersPage() {
  const { businessId } = await requireBusinessUser();
  return (
    <DashboardShell title="Customers" current="customers">
      <section aria-labelledby="add-customer-heading" className="flex flex-col gap-4">
        <h2 id="add-customer-heading" className="text-lg font-semibold">
          Add a customer
        </h2>
        <AddCustomerForm />
      </section>
      <DashboardSection id="customers" title="Your customers" loadingLabel="Loading your customers…">
        <CustomersSection businessId={businessId} />
      </DashboardSection>
    </DashboardShell>
  );
}

async function CustomersSection({ businessId }: { businessId: string }) {
  return <CustomersList customers={await listCustomers(getPrisma(), businessId)} />;
}
