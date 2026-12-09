"use server";

import { redirect } from "next/navigation";
import { ROUTES } from "@/lib/auth/routes";
import { getCurrentUser } from "@/lib/auth/session";
import { parseFormData, pickValues, type FormState } from "@/lib/forms";
import { AlreadyOnboardedError, onboardBusiness } from "@/lib/onboarding/onboarding";
import { getOnboardingStore } from "@/lib/onboarding/onboarding-store";
import { createBusinessSchema, type CreateBusinessInput } from "@/lib/onboarding/schema";

export type CreateBusinessState = FormState<CreateBusinessInput>;

/** Creates the signed-in user's business, then opens the dashboard. */
export async function createBusinessAction(
  _previous: CreateBusinessState,
  formData: FormData,
): Promise<CreateBusinessState> {
  // Server actions are public endpoints: check the session here, not just on the page.
  const user = await getCurrentUser();
  if (!user) redirect(ROUTES.signIn);

  const values = pickValues(formData, ["name"]);
  const parsed = parseFormData(createBusinessSchema, formData);
  if (!parsed.success) return { fieldErrors: parsed.fieldErrors, values };

  try {
    await onboardBusiness(getOnboardingStore(), user, parsed.data);
  } catch (error) {
    // A double submit or a second tab got there first; the books are already open.
    if (!(error instanceof AlreadyOnboardedError)) throw error;
  }
  redirect(ROUTES.dashboard);
}
