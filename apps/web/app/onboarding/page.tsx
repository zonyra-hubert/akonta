import { DEFAULT_CHART_OF_ACCOUNTS } from "@akonta/db";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BusinessForm } from "@/components/onboarding/business-form";
import { ROUTES } from "@/lib/auth/routes";
import { requireUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Set up your business · Akonta" };

export default async function OnboardingPage() {
  const user = await requireUser();
  if (user.businessId) redirect(ROUTES.dashboard);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-lg flex-col justify-center gap-8 px-6 py-12">
      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium uppercase tracking-wide text-emerald-700">Step 1 of 1</p>
        <h1 className="text-2xl font-semibold">Akwaaba, {user.name.split(" ")[0]}. Tell us about your business.</h1>
        <p className="text-stone-600">We will open a set of books for it, ready for your first payment.</p>
      </div>

      <BusinessForm />

      <details className="rounded-lg border border-stone-200 bg-white px-4 py-3 text-sm">
        <summary className="cursor-pointer font-medium text-stone-800">
          What we set up for you ({DEFAULT_CHART_OF_ACCOUNTS.length} accounts)
        </summary>
        <ul className="mt-3 grid gap-1 text-stone-600">
          {DEFAULT_CHART_OF_ACCOUNTS.map((account) => (
            <li key={account.code} className="flex gap-3">
              <span className="w-12 font-mono text-stone-400">{account.code}</span>
              <span>{account.name}</span>
            </li>
          ))}
        </ul>
      </details>
    </main>
  );
}
