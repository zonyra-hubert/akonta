import Link from "next/link";
import { ROUTES } from "@/lib/auth/routes";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-4 px-6">
      <p className="text-sm font-medium uppercase tracking-wide text-emerald-700">Akonta</p>
      <h1 className="text-4xl font-semibold leading-tight">
        Know where every cedi went.
      </h1>
      <p className="text-lg text-stone-600">
        Connect Paystack, keep a ledger that always balances, and ask your books questions in plain
        language.
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <Link
          href={ROUTES.signUp}
          className="rounded-lg bg-emerald-700 px-4 py-2.5 font-medium text-white transition hover:bg-emerald-800"
        >
          Create an account
        </Link>
        <Link
          href={ROUTES.signIn}
          className="rounded-lg border border-stone-300 px-4 py-2.5 font-medium text-stone-800 transition hover:bg-stone-100"
        >
          Sign in
        </Link>
      </div>
    </main>
  );
}
