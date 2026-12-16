"use client";

import { useRouter } from "next/navigation";
import { startTransition } from "react";

interface DashboardErrorProps {
  /** Next.js strips the message of a server error in production and leaves this id for the logs. */
  readonly error: Error & { readonly digest?: string };
  readonly reset: () => void;
}

/**
 * Shown when the dashboard's data cannot be loaded (the database is down, say). Better no
 * figures than wrong ones: a failed read must never be mistaken for a day without sales.
 */
export default function DashboardError({ error, reset }: DashboardErrorProps) {
  const router = useRouter();

  function retry() {
    // reset() alone re-renders the failed output; refresh() fetches it from the server again.
    startTransition(() => {
      router.refresh();
      reset();
    });
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col items-start justify-center gap-4 px-6 py-10">
      <div role="alert">
        <h1 className="text-2xl font-semibold">We could not load your dashboard</h1>
        <p className="mt-2 text-stone-600">
          Your books are safe; we just cannot read them right now. Try again in a moment.
        </p>
      </div>
      <button
        type="button"
        onClick={retry}
        className="rounded-lg bg-emerald-700 px-4 py-2.5 font-medium text-white transition hover:bg-emerald-800"
      >
        Try again
      </button>
      {error.digest && <p className="text-sm text-stone-500">Error reference: {error.digest}</p>}
    </main>
  );
}
