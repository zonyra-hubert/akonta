import type { Metadata } from "next";
import Link from "next/link";
import { SignInForm } from "@/components/auth/sign-in-form";
import { ROUTES, safeCallbackUrl } from "@/lib/auth/routes";

export const metadata: Metadata = { title: "Sign in · Akonta" };

interface SignInPageProps {
  readonly searchParams: Promise<{ callbackUrl?: string | string[] }>;
}

export default async function SignInPage({ searchParams }: SignInPageProps) {
  const { callbackUrl } = await searchParams;
  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Welcome back</h1>
        <p className="text-stone-600">Sign in to see your books.</p>
      </div>
      <SignInForm callbackUrl={safeCallbackUrl(callbackUrl)} />
      <p className="text-sm text-stone-600">
        New to Akonta?{" "}
        <Link href={ROUTES.signUp} className="font-medium text-emerald-700 underline-offset-4 hover:underline">
          Create an account
        </Link>
      </p>
    </>
  );
}
