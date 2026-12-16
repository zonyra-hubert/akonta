import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { DashboardSection, LoadingNote } from "@/components/dashboard/dashboard-section";
import { RecentPaymentsSection } from "@/components/dashboard/recent-payments-section";
import { RevenueSection } from "@/components/dashboard/revenue-section";
import { PaystackSection } from "@/components/paystack/paystack-section";
import { getBusinessSummary } from "@/lib/business/summary";
import { homePathFor } from "@/lib/auth/routes";
import { requireUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Dashboard · Akonta" };

interface DashboardProps {
  /** Paystack appends `?reference=…` (and `trxref`) when it sends the payer back here. */
  searchParams: Promise<{ reference?: string | string[] }>;
}

export default async function DashboardPage({ searchParams }: DashboardProps) {
  const user = await requireUser();
  if (!user.businessId) redirect(homePathFor(user));

  const [business, { reference }] = await Promise.all([getBusinessSummary(user.businessId), searchParams]);
  // The user row points at a business that is gone; onboarding cannot fix that, so fail loudly.
  if (!business) throw new Error(`Business ${user.businessId} for user ${user.id} was not found.`);

  const returnedReference = typeof reference === "string" ? reference : undefined;
  // One clock reading for the whole page, so every section agrees on what "today" is.
  const now = new Date();

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-10 px-6 py-10">
      <header className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium uppercase tracking-wide text-emerald-700">Akonta</p>
          <h1 className="text-2xl font-semibold">{business.name}</h1>
        </div>
        <SignOutButton />
      </header>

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
    </main>
  );
}
