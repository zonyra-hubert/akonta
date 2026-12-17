import type { Metadata } from "next";
import { Suspense } from "react";
import { DashboardSection, LoadingNote } from "@/components/dashboard/dashboard-section";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { RecentPaymentsSection } from "@/components/dashboard/recent-payments-section";
import { RevenueSection } from "@/components/dashboard/revenue-section";
import { PaystackSection } from "@/components/paystack/paystack-section";
import { getBusinessSummary } from "@/lib/business/summary";
import { requireBusinessUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Dashboard · Akonta" };

interface DashboardProps {
  /** Paystack appends `?reference=…` (and `trxref`) when it sends the payer back here. */
  searchParams: Promise<{ reference?: string | string[] }>;
}

export default async function DashboardPage({ searchParams }: DashboardProps) {
  const user = await requireBusinessUser();
  const [business, { reference }] = await Promise.all([getBusinessSummary(user.businessId), searchParams]);
  // The user row points at a business that is gone; onboarding cannot fix that, so fail loudly.
  if (!business) throw new Error(`Business ${user.businessId} for user ${user.id} was not found.`);

  const returnedReference = typeof reference === "string" ? reference : undefined;
  // One clock reading for the whole page, so every section agrees on what "today" is.
  const now = new Date();

  return (
    <DashboardShell title={business.name} current="home">
      {returnedReference && (
        <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          Back from Paystack (reference <span className="font-mono">{returnedReference}</span>). The payment is
          recorded as pending until Paystack confirms it.
        </p>
      )}

      <DashboardSection id="revenue" title="Revenue" loadingLabel="Adding up your sales…">
        <RevenueSection businessId={business.id} now={now} />
      </DashboardSection>

      <DashboardSection id="recent-payments" title="Recent payments" loadingLabel="Loading your payments…">
        <RecentPaymentsSection businessId={business.id} now={now} />
      </DashboardSection>

      <Suspense fallback={<LoadingNote label="Checking your Paystack connection…" />}>
        <PaystackSection user={user} business={business} />
      </Suspense>

      <p className="text-sm text-stone-500">Signed in as {user.email}</p>
    </DashboardShell>
  );
}
