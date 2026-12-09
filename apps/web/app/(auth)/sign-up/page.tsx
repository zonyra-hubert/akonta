import type { Metadata } from "next";
import Link from "next/link";
import { SignUpForm } from "@/components/auth/sign-up-form";
import { ROUTES } from "@/lib/auth/routes";

export const metadata: Metadata = { title: "Create your account · Akonta" };

export default function SignUpPage() {
  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Create your account</h1>
        <p className="text-stone-600">Set up your books in a couple of minutes.</p>
      </div>
      <SignUpForm />
      <p className="text-sm text-stone-600">
        Already have an account?{" "}
        <Link href={ROUTES.signIn} className="font-medium text-emerald-700 underline-offset-4 hover:underline">
          Sign in
        </Link>
      </p>
    </>
  );
}
