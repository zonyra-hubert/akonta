"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ApiError, getApiClient } from "@/lib/api/client";
import { formStateFromApiError } from "@/lib/api/form-errors";
import { ROUTES } from "@/lib/auth/routes";
import { getCurrentUser } from "@/lib/auth/session";
import { parseFormData, pickValues, type FormState } from "@/lib/forms";
import {
  connectPaystackFormSchema,
  testPaymentFormSchema,
  type ConnectPaystackForm,
  type TestPaymentForm,
} from "@/lib/paystack/schemas";

export type ConnectPaystackState = FormState<ConnectPaystackForm>;
/** The form's fields as typed (the amount is still cedis text here). */
type TestPaymentFields = Record<keyof TestPaymentForm, string>;
export type TestPaymentState = FormState<TestPaymentFields>;

/** Server actions are public endpoints, so each one checks the session itself. */
async function requireUserId(): Promise<string> {
  const user = await getCurrentUser();
  if (!user) redirect(ROUTES.signIn);
  return user.id;
}

/** Verifies and stores the business's Paystack test keys through the API. */
export async function connectPaystackAction(
  _previous: ConnectPaystackState,
  formData: FormData,
): Promise<ConnectPaystackState> {
  const userId = await requireUserId();
  // Never echo the secret key back into the page; the public key is safe to keep.
  const values = pickValues(formData, ["publicKey"]);
  const parsed = parseFormData(connectPaystackFormSchema, formData);
  if (!parsed.success) return { fieldErrors: parsed.fieldErrors, values };

  try {
    await getApiClient().forUser(userId).connectPaystack(parsed.data);
  } catch (error) {
    return { ...formStateFromApiError<ConnectPaystackForm>(error), values };
  }
  revalidatePath(ROUTES.dashboard);
  return {};
}

/** Forgets the business's Paystack keys. */
export async function disconnectPaystackAction(): Promise<void> {
  const userId = await requireUserId();
  try {
    await getApiClient().forUser(userId).disconnectPaystack();
  } catch (error) {
    // Already disconnected (e.g. in another tab) is the outcome the owner wanted.
    if (!(error instanceof ApiError && error.code === "PAYSTACK_NOT_CONNECTED")) throw error;
  }
  revalidatePath(ROUTES.dashboard);
}

/** Starts a Paystack test checkout and sends the owner to it. */
export async function startTestPaymentAction(
  _previous: TestPaymentState,
  formData: FormData,
): Promise<TestPaymentState> {
  const userId = await requireUserId();
  const values = pickValues(formData, ["amount", "email"]);
  const parsed = parseFormData(testPaymentFormSchema, formData);
  if (!parsed.success) return { fieldErrors: parsed.fieldErrors, values };

  let checkoutUrl: string;
  try {
    const payment = await getApiClient()
      .forUser(userId)
      .initializePayment({ amountPesewas: parsed.data.amount, email: parsed.data.email });
    checkoutUrl = payment.checkoutUrl;
  } catch (error) {
    return { ...formStateFromApiError<TestPaymentFields>(error, { amountPesewas: "amount" }), values };
  }
  // redirect() throws, so it must stay outside the try block.
  redirect(checkoutUrl);
}
