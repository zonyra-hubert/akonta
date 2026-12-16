import type { BusinessSummary } from "@/lib/business/summary";

/** What is left to do before payments can come in. Shown until Paystack is connected. */
export function SetupChecklist({ business }: { business: BusinessSummary }) {
  return (
    <section aria-labelledby="setup-heading" className="rounded-xl border border-stone-200 bg-white p-6">
      <h2 id="setup-heading" className="text-lg font-semibold">
        Your books are open
      </h2>
      <p className="mt-1 text-stone-600">
        {business.accountCount} accounts are ready in {business.currency}. Every payment will be recorded as a
        balanced journal entry.
      </p>
      <ol className="mt-4 list-inside list-decimal space-y-1 text-stone-700">
        <li className="text-stone-500 line-through">Create your account</li>
        <li className="text-stone-500 line-through">Set up your business</li>
        <li>Connect Paystack in test mode</li>
      </ol>
    </section>
  );
}
