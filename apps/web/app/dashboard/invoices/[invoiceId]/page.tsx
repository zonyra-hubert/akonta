import { InvoiceStatus, getPrisma } from "@akonta/db";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { InvoiceSummary } from "@/components/invoices/invoice-summary";
import { PaymentLinkCard } from "@/components/invoices/payment-link-card";
import { requireBusinessUser } from "@/lib/auth/session";
import { findInvoice } from "@/lib/invoices/invoices";

export const metadata: Metadata = { title: "Invoice · Akonta" };

interface InvoicePageProps {
  params: Promise<{ invoiceId: string }>;
}

export default async function InvoicePage({ params }: InvoicePageProps) {
  const [{ businessId }, { invoiceId }] = await Promise.all([requireBusinessUser(), params]);
  const invoice = await findInvoice(getPrisma(), businessId, invoiceId);
  // Also for another business's invoice: its existence is none of the visitor's business.
  if (!invoice) notFound();

  return (
    <DashboardShell title={invoice.number} current="invoices">
      <InvoiceSummary invoice={invoice} now={new Date()} />
      {invoice.status === InvoiceStatus.OPEN && (
        <PaymentLinkCard
          invoiceId={invoice.id}
          paymentUrl={invoice.paymentUrl}
          needsEmail={invoice.customerEmail === null}
        />
      )}
    </DashboardShell>
  );
}
