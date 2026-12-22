import { InvoiceStatus } from "@akonta/db";
import { z } from "zod";
import type { InvoiceSummary } from "../data-source.js";
import { ActionNotPossibleError } from "../errors.js";
import { money, moneySchema } from "../money.js";
import { calendarDateSchema } from "../periods.js";
import { defineTool } from "../tool.js";
import { formatDay, propose, proposalOutputFields } from "./proposals.js";

const NAME = "send_reminder" as const;

/** Invoice numbers as the API issues them ("INV-0007"); the model may write them in any case. */
const INVOICE_NUMBER = /^INV-\d{4,}$/;

const input = z
  .object({
    invoice_number: z
      .string()
      .trim()
      .toUpperCase()
      .regex(INVOICE_NUMBER, "must be an invoice number like INV-0007")
      .describe("The invoice to remind the customer about, e.g. INV-0007. Look it up with list_unpaid_invoices first."),
  })
  .strict();

const output = z
  .object({
    ...proposalOutputFields,
    action: z.literal(NAME),
    reminder: z
      .object({
        invoice_number: z.string(),
        customer: z.string(),
        /** Where the reminder will go. */
        customer_email: z.string(),
        /** What is still owed on the invoice. */
        due: moneySchema,
        due_date: calendarDateSchema.nullable(),
      })
      .strict(),
  })
  .strict();

/**
 * Prepares a payment reminder for the owner to approve. Only an open invoice with money still
 * owed, to a customer with an email address, qualifies; the reminder is only sent if the owner
 * approves it.
 */
export const sendReminder = defineTool({
  name: NAME,
  description:
    "Prepares an email reminder to the customer on an unpaid invoice, with a link to pay it, and asks the owner to approve it. It does NOT send anything: the reminder goes only when the owner presses Approve in the chat. Use it when the owner asks you to remind or chase a customer. Find the invoice number with list_unpaid_invoices first.",
  input,
  output,
  async run({ invoice_number }, context) {
    const invoice = await context.data.findInvoice(context.businessId, invoice_number);
    if (!invoice) {
      throw new ActionNotPossibleError(NAME, `There is no invoice ${invoice_number}. Check the number with list_unpaid_invoices.`);
    }
    const email = remindable(invoice);
    const due = money(invoice.amountPesewas - invoice.amountPaidPesewas);
    const whenDue = invoice.dueDate ? `, due ${formatDay(invoice.dueDate)}` : "";
    const summary = `Email ${invoice.customerName} (${email}) a reminder to pay ${due.formatted} on ${invoice.number}${whenDue}`;

    const proposed = await propose(NAME, { kind: NAME, params: { invoiceId: invoice.id }, summary }, context);
    return {
      ...proposed,
      action: NAME,
      reminder: {
        invoice_number: invoice.number,
        customer: invoice.customerName,
        customer_email: email,
        due,
        due_date: invoice.dueDate,
      },
    };
  },
});

/** The address to remind, or why this invoice cannot be reminded about. */
function remindable(invoice: InvoiceSummary): string {
  const { number, status, customerName, customerEmail } = invoice;
  if (status === InvoiceStatus.PAID || (status === InvoiceStatus.OPEN && invoice.amountPaidPesewas >= invoice.amountPesewas)) {
    throw new ActionNotPossibleError(NAME, `${number} is already paid in full, so there is nothing to remind ${customerName} about.`);
  }
  if (status === InvoiceStatus.VOID) {
    throw new ActionNotPossibleError(NAME, `${number} was cancelled, so ${customerName} owes nothing on it.`);
  }
  if (status === InvoiceStatus.DRAFT) {
    throw new ActionNotPossibleError(NAME, `${number} is a draft that was never sent, so it cannot be chased yet.`);
  }
  if (!customerEmail) {
    throw new ActionNotPossibleError(
      NAME,
      `${customerName} has no email address on file, so a reminder cannot be sent. The owner can add one on the Customers page.`,
    );
  }
  return customerEmail;
}
