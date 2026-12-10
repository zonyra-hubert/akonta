import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { PaystackCard } from "@/components/paystack/paystack-card";
import { getApiClient } from "@/lib/api/client";
import { getBusinessSummary } from "@/lib/business/summary";
import { homePathFor } from "@/lib/auth/routes";
import { requireUser } from "@/lib/auth/session";
import { loadPaystackCardState } from "@/lib/paystack/connection-state";

export const metadata: Metadata = { title: "Dashboard · Akonta" };

interface DashboardProps {
  /** Paystack appends `?reference=…` (and `trxref`) when it sends the payer back here. */
  searchParams: Promise<{ reference?: string | string[] }>;
}

export default async function DashboardPage({ searchParams }: DashboardProps) {
  const user = await requireUser();
  if (!user.businessId) redirect(homePathFor(user));

  const [business, paystack, { reference }] = await Promise.all([
    getBusinessSummary(user.businessId),
    loadPaystackCardState(getApiClient().forUser(user.id)),
    searchParams,
  ]);
  // The user row points at a business that is gone; onboarding cannot fix that, so fail loudly.
  if (!business) throw new Error(`Business ${user.businessId} for user ${user.id} was not found.`);

  const returnedReference = typeof reference === "string" ? reference : undefined;
  const connected = paystack.status === "connected";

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

      <section className="rounded-xl border border-stone-200 bg-white p-6">
        <h2 className="text-lg font-semibold">Your books are open</h2>
        <p className="mt-1 text-stone-600">
          {business.accountCount} accounts are ready in {business.currency}. Every payment will be
          recorded as a balanced journal entry.
        </p>
        <ol className="mt-4 list-inside list-decimal space-y-1 text-stone-700">
          <li className="text-stone-400 line-through">Create your account</li>
          <li className="text-stone-400 line-through">Set up your business</li>
          <li className={connected ? "text-stone-400 line-through" : undefined}>
            Connect Paystack in test mode
          </li>
        </ol>
      </section>

      <PaystackCard state={paystack} ownerEmail={user.email} />

      <p className="text-sm text-stone-500">Signed in as {user.email}</p>
    </main>
  );
}
