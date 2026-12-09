"use server";

import { AuthError } from "next-auth";
import { signIn, signOut } from "@/auth";
import { ROUTES, safeCallbackUrl } from "@/lib/auth/routes";
import { signInSchema, signUpSchema, type SignInInput, type SignUpInput } from "@/lib/auth/schemas";
import { getUserStore } from "@/lib/auth/user-store";
import { EmailTakenError, registerUser } from "@/lib/auth/users";
import { parseFormData, pickValues, type FormState } from "@/lib/forms";

export type SignUpState = FormState<SignUpInput>;
export type SignInState = FormState<SignInInput>;

/** Creates an account, signs the new user in and sends them to onboarding. */
export async function signUpAction(_previous: SignUpState, formData: FormData): Promise<SignUpState> {
  const values = pickValues(formData, ["name", "email"]);
  const parsed = parseFormData(signUpSchema, formData);
  if (!parsed.success) return { fieldErrors: parsed.fieldErrors, values };

  try {
    await registerUser(getUserStore(), parsed.data);
  } catch (error) {
    if (error instanceof EmailTakenError) {
      return { fieldErrors: { email: ["That email already has an account. Sign in instead."] }, values };
    }
    throw error;
  }

  // On success signIn() throws Next's redirect, which must be allowed to propagate.
  await signIn("credentials", {
    email: parsed.data.email,
    password: parsed.data.password,
    redirectTo: ROUTES.onboarding,
  });
  return {};
}

/** Signs a user in and returns them to the page they were trying to reach. */
export async function signInAction(_previous: SignInState, formData: FormData): Promise<SignInState> {
  const values = pickValues(formData, ["email"]);
  const parsed = parseFormData(signInSchema, formData);
  if (!parsed.success) return { fieldErrors: parsed.fieldErrors, values };

  try {
    await signIn("credentials", {
      ...parsed.data,
      redirectTo: safeCallbackUrl(formData.get("callbackUrl")),
    });
  } catch (error) {
    if (error instanceof AuthError) {
      // One message for unknown email and wrong password alike, so the form does not
      // reveal which addresses have accounts.
      const formError =
        error.type === "CredentialsSignin"
          ? "That email and password do not match. Try again."
          : "We could not sign you in just now. Please try again.";
      return { formError, values };
    }
    throw error;
  }
  return {};
}

/** Ends the session and returns to the landing page. */
export async function signOutAction(): Promise<void> {
  await signOut({ redirectTo: ROUTES.home });
}
