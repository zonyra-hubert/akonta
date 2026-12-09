import Link from "next/link";

/** Centred card shared by the sign-in and sign-up pages. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-sm flex-col justify-center gap-8 px-6 py-12">
      <Link href="/" className="text-sm font-medium uppercase tracking-wide text-emerald-700">
        Akonta
      </Link>
      {children}
    </main>
  );
}
