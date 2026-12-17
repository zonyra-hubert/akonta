import { InvoiceStatus } from "@akonta/db";
import { z } from "zod";
import type { StartCheckout } from "../payments/start-checkout.js";
import { InvoiceError } from "./errors.js";
import type { InvoiceStore, PaymentLink } from "./invoice-store.js";

export const createPaymentLinkSchema = z.object({
  /** Who Paystack collects from. Defaults to the customer's email on file. */
  email: z.string().trim().toLowerCase().pipe(z.email("Enter the payer's email address.")).nullish(),
});

export type CreatePaymentLinkInput = z.input<typeof createPaymentLinkSchema>;

export type CreatePaymentLink = (
  businessId: string,
  invoiceId: string,
  input?: CreatePaymentLinkInput,
) => Promise<PaymentLink>;

export interface CreatePaymentLinkOptions {
  readonly invoices: InvoiceStore;
  readonly startCheckout: StartCheckout;
  /** Where Paystack sends the customer after paying. They have no account, so a public page. */
  readonly callbackUrl: string;
}

/**
 * Gets the link a customer pays an invoice with: a Paystack checkout for what is still owed.
 *
 * An invoice has at most one unpaid link. Asking again returns the same one, so a link the owner
 * already shared keeps working and a customer is never holding two that could both be paid. Two
 * requests at once may both open a checkout with Paystack, but only the first to be stored is
 * ever returned; nobody sees the other, so nobody can pay it.
 *
 * @throws ZodError for invalid input (routes validate first, so this is a backstop).
 * @throws InvoiceError INVOICE_NOT_FOUND, INVOICE_NOT_PAYABLE or PAYER_EMAIL_REQUIRED.
 * @throws PaystackConnectionError NOT_CONNECTED, or PaystackError from Paystack.
 */
export function createCreatePaymentLink({
  invoices,
  startCheckout,
  callbackUrl,
}: CreatePaymentLinkOptions): CreatePaymentLink {
  return async (businessId, invoiceId, input = {}) => {
    const { email } = createPaymentLinkSchema.parse(input);

    const invoice = await invoices.findForPayment(businessId, invoiceId);
    if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND", "That invoice does not exist.");
    if (invoice.status !== InvoiceStatus.OPEN) throw notPayable(invoice.number);
    if (invoice.openLink) return invoice.openLink;

    const payerEmail = email ?? invoice.customerEmail;
    if (!payerEmail) {
      throw new InvoiceError(
        "PAYER_EMAIL_REQUIRED",
        "Paystack needs an email address to send the receipt to. Enter the payer's.",
      );
    }

    const amountPesewas = invoice.amountPesewas - invoice.amountPaidPesewas;
    const checkout = await startCheckout({
      businessId,
      amountPesewas,
      email: payerEmail,
      callbackUrl,
      // For the owner, reading Paystack's dashboard. Akonta matches payments by reference.
      metadata: { akonta_invoice_number: invoice.number },
    });

    const link = await invoices.savePaymentLink({
      businessId,
      invoiceId,
      customerId: invoice.customerId,
      reference: checkout.reference,
      amountPesewas,
      currency: invoice.currency,
      payerEmail,
      checkoutUrl: checkout.checkoutUrl,
    });
    // Settled or cancelled while we were talking to Paystack.
    if (!link) throw notPayable(invoice.number);
    return link;
  };
}

function notPayable(number: string): InvoiceError {
  return new InvoiceError("INVOICE_NOT_PAYABLE", `${number} is not waiting for a payment.`);
}
