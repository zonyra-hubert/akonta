import { z } from "zod";
import { cedisAmountField } from "@/lib/money";

/** The "new invoice" form. */
export const invoiceFormSchema = z.object({
  customerId: z.string({ error: "Choose a customer." }).min(1, "Choose a customer."),
  amount: cedisAmountField("The smallest invoice is GHS 0.10."),
  description: z
    .string()
    .trim()
    .max(200, "Use at most 200 characters.")
    .optional()
    .transform((value) => value || undefined),
  /** From a date input, which submits YYYY-MM-DD, or "" when left empty. */
  dueDate: z
    .string()
    .optional()
    .transform((value) => value || undefined)
    .pipe(z.iso.date("Choose a valid date.").optional()),
});
export type InvoiceForm = z.output<typeof invoiceFormSchema>;

/** The payment link form. The email is only asked for when the customer has none on file. */
export const paymentLinkFormSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email("Enter a valid email address."))
    .optional(),
});
export type PaymentLinkForm = z.output<typeof paymentLinkFormSchema>;
