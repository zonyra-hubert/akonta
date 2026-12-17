import { MAX_TRANSACTION_PESEWAS } from "@akonta/paystack";
import { z } from "zod";
import { MIN_PAYMENT_PESEWAS } from "../payments/initialize-payment.js";
import { InvoiceError } from "./errors.js";
import type { InvoiceStore, StoredInvoice } from "./invoice-store.js";

export const MAX_DESCRIPTION_LENGTH = 200;

export const createInvoiceSchema = z.object({
  customerId: z.string("Choose a customer.").min(1, "Choose a customer.").max(50),
  /** Whole pesewas, within what Paystack can collect in one payment. */
  amountPesewas: z
    .number("Enter an amount.")
    .int("Amount must be a whole number of pesewas.")
    .min(MIN_PAYMENT_PESEWAS, "The smallest invoice is GHS 0.10.")
    .max(MAX_TRANSACTION_PESEWAS, "Amount is too large."),
  /** What the customer is paying for. */
  description: z
    .string()
    .trim()
    .max(MAX_DESCRIPTION_LENGTH, `Use at most ${MAX_DESCRIPTION_LENGTH} characters.`)
    .nullish()
    .transform((value) => value || null),
  /** A calendar date (YYYY-MM-DD). A timestamp is refused: its day depends on the time zone. */
  dueDate: z.iso.date("Enter a date like 2026-12-31.").nullish(),
});

export type CreateInvoiceInput = z.input<typeof createInvoiceSchema>;

export type CreateInvoice = (businessId: string, input: CreateInvoiceInput) => Promise<StoredInvoice>;

export interface CreateInvoiceOptions {
  readonly invoices: InvoiceStore;
  /** Injected for deterministic tests. */
  readonly now?: () => Date;
}

/**
 * Issues an invoice to one of the business's customers.
 *
 * Nothing is posted to the ledger. Akonta keeps books on a cash basis: revenue is booked when
 * the money arrives, so an unpaid invoice is a promise to track, not income to report. Posting
 * here as well would count the sale twice once the payment lands.
 *
 * @throws ZodError for invalid input (routes validate first, so this is a backstop).
 * @throws InvoiceError CUSTOMER_NOT_FOUND, also for another business's customer.
 */
export function createCreateInvoice({ invoices, now = () => new Date() }: CreateInvoiceOptions): CreateInvoice {
  return async (businessId, input) => {
    const { dueDate, ...details } = createInvoiceSchema.parse(input);
    const invoice = await invoices.create({
      ...details,
      businessId,
      currency: "GHS",
      dueDate: dueDate ? new Date(`${dueDate}T00:00:00.000Z`) : null,
      issuedAt: now(),
    });
    if (!invoice) throw new InvoiceError("CUSTOMER_NOT_FOUND", "That customer does not exist.");
    return invoice;
  };
}
