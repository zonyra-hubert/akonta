"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ApiError, getApiClient } from "@/lib/api/client";
import { formStateFromApiError } from "@/lib/api/form-errors";
import { invoicePath } from "@/lib/auth/routes";
import { requireBusinessUser } from "@/lib/auth/session";
import { parseFormData, pickValues, type FormState } from "@/lib/forms";
import {
  invoiceFormSchema,
  paymentLinkFormSchema,
  type InvoiceForm,
  type PaymentLinkForm,
} from "@/lib/invoices/schemas";

/** The form's fields as typed (the amount is still cedis text here). */
type InvoiceFields = Record<keyof InvoiceForm, string>;
export type CreateInvoiceState = FormState<InvoiceFields>;
export type PaymentLinkState = FormState<PaymentLinkForm>;

/** Issues an invoice and opens its page, where the payment link is created. */
export async function createInvoiceAction(
  _previous: CreateInvoiceState,
  formData: FormData,
): Promise<CreateInvoiceState> {
  // Server actions are public endpoints, so each one checks the session itself.
  const user = await requireBusinessUser();
  const values = pickValues(formData, ["customerId", "amount", "description", "dueDate"]);
  const parsed = parseFormData(invoiceFormSchema, formData);
  if (!parsed.success) return { fieldErrors: parsed.fieldErrors, values };

  const { amount: amountPesewas, ...details } = parsed.data;
  let invoiceId: string;
  try {
    ({ id: invoiceId } = await getApiClient().forUser(user.id).createInvoice({ ...details, amountPesewas }));
  } catch (error) {
    return { ...formStateFromApiError<InvoiceFields>(error, { amountPesewas: "amount" }), values };
  }
  // redirect() throws, so it must stay outside the try block.
  redirect(invoicePath(invoiceId));
}

/** Creates (or fetches) the invoice's payment link; the refreshed page then shows it. */
export async function createPaymentLinkAction(
  invoiceId: string,
  _previous: PaymentLinkState,
  formData: FormData,
): Promise<PaymentLinkState> {
  const user = await requireBusinessUser();
  const values = pickValues(formData, ["email"]);
  const parsed = parseFormData(paymentLinkFormSchema, formData);
  if (!parsed.success) return { fieldErrors: parsed.fieldErrors, values };

  try {
    await getApiClient().forUser(user.id).createPaymentLink(invoiceId, parsed.data);
  } catch (error) {
    // Paid in the meantime: show the page as it is now rather than an error.
    if (!(error instanceof ApiError && error.code === "INVOICE_NOT_PAYABLE")) {
      return { ...formStateFromApiError<PaymentLinkForm>(error), values };
    }
  }
  revalidatePath(invoicePath(invoiceId));
  return {};
}
