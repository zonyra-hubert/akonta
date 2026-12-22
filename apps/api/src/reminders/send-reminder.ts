import { InvoiceStatus } from "@akonta/db";
import { isPaystackError } from "@akonta/paystack";
import { InvoiceError } from "../invoices/errors.js";
import type { InvoiceStore } from "../invoices/invoice-store.js";
import type { CreatePaymentLink } from "../invoices/payment-link.js";
import { PaystackConnectionError } from "../paystack/connection-service.js";
import type { ReminderSender } from "./reminder-sender.js";

/** What a sent reminder said, recorded as the approved action's result. */
export interface SentReminder {
  readonly invoiceId: string;
  readonly invoiceNumber: string;
  readonly sentTo: string;
  readonly amountDuePesewas: number;
  /** Null when no Paystack link could be included. */
  readonly paymentUrl: string | null;
}

export type SendReminder = (businessId: string, invoiceId: string) => Promise<SentReminder>;

export interface SendReminderOptions {
  readonly invoices: InvoiceStore;
  readonly createPaymentLink: CreatePaymentLink;
  readonly sender: ReminderSender;
  /** The business's display name, signed at the bottom; null if unknown. */
  readonly businessName: (businessId: string) => Promise<string | null>;
  /** Told when a reminder goes out without a link, so an operator can see why. */
  readonly onLinkUnavailable?: (error: unknown) => void;
}

/**
 * Emails a customer a reminder of what they still owe on an invoice, with the invoice's payment
 * link. Everything is checked again here, at sending time: the invoice may have been paid since
 * the agent proposed the reminder.
 *
 * A reminder without a link still helps, so when Paystack is not connected or does not answer,
 * it goes out asking the customer to get in touch instead.
 *
 * @throws InvoiceError INVOICE_NOT_FOUND, INVOICE_NOT_PAYABLE (paid, voided or a draft) or
 *   PAYER_EMAIL_REQUIRED (the customer has no email address).
 */
export function createSendReminder({
  invoices,
  createPaymentLink,
  sender,
  businessName,
  onLinkUnavailable,
}: SendReminderOptions): SendReminder {
  return async (businessId, invoiceId) => {
    const invoice = await invoices.findForPayment(businessId, invoiceId);
    if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND", "That invoice does not exist.");
    const amountDuePesewas = invoice.amountPesewas - invoice.amountPaidPesewas;
    if (invoice.status !== InvoiceStatus.OPEN || amountDuePesewas <= 0) {
      throw new InvoiceError("INVOICE_NOT_PAYABLE", `${invoice.number} is not waiting for a payment, so no reminder was sent.`);
    }
    if (!invoice.customerEmail) {
      throw new InvoiceError("PAYER_EMAIL_REQUIRED", `${invoice.customerName} has no email address to send a reminder to.`);
    }

    const paymentUrl = await linkFor(businessId, invoiceId);
    await sender.send({
      to: invoice.customerEmail,
      customerName: invoice.customerName,
      businessName: (await businessName(businessId)) ?? "Your supplier",
      invoiceNumber: invoice.number,
      amountDuePesewas,
      dueDate: invoice.dueDate?.toISOString().slice(0, 10) ?? null,
      paymentUrl,
    });
    return { invoiceId, invoiceNumber: invoice.number, sentTo: invoice.customerEmail, amountDuePesewas, paymentUrl };
  };

  /** The invoice's one payment link, or null if Paystack cannot give one right now. */
  async function linkFor(businessId: string, invoiceId: string): Promise<string | null> {
    try {
      return (await createPaymentLink(businessId, invoiceId)).checkoutUrl;
    } catch (error) {
      if (!(error instanceof PaystackConnectionError || isPaystackError(error))) throw error;
      onLinkUnavailable?.(error);
      return null;
    }
  }
}
