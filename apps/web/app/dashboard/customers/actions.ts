"use server";

import { revalidatePath } from "next/cache";
import { ApiError, getApiClient } from "@/lib/api/client";
import { formStateFromApiError } from "@/lib/api/form-errors";
import { ROUTES } from "@/lib/auth/routes";
import { requireBusinessUser } from "@/lib/auth/session";
import { customerFormSchema, type CustomerForm } from "@/lib/customers/schemas";
import { parseFormData, pickValues, type FormState } from "@/lib/forms";

export interface AddCustomerState extends FormState<CustomerForm> {
  /** The name of the customer just added, to confirm it. */
  readonly added?: string;
}

/** Adds a customer to the signed-in owner's business through the API. */
export async function addCustomerAction(_previous: AddCustomerState, formData: FormData): Promise<AddCustomerState> {
  // Server actions are public endpoints, so each one checks the session itself.
  const user = await requireBusinessUser();
  const values = pickValues(formData, ["name", "email", "phone"]);
  const parsed = parseFormData(customerFormSchema, formData);
  if (!parsed.success) return { fieldErrors: parsed.fieldErrors, values };

  let added: string;
  try {
    ({ name: added } = await getApiClient().forUser(user.id).createCustomer(parsed.data));
  } catch (error) {
    if (error instanceof ApiError && error.code === "CUSTOMER_EMAIL_TAKEN") {
      return { fieldErrors: { email: [error.message] }, values };
    }
    return { ...formStateFromApiError<CustomerForm>(error), values };
  }
  revalidatePath(ROUTES.customers);
  return { added };
}
