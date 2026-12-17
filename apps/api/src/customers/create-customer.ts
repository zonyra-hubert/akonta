import { z } from "zod";
import type { CustomerStore, StoredCustomer } from "./customer-store.js";

export const MAX_CUSTOMER_NAME_LENGTH = 120;

/** Digits with the punctuation people type: "024 123 4567", "+233 (0)24-123-4567". */
const PHONE_PATTERN = /^\+?[\d\s()-]+$/;

export const createCustomerSchema = z.object({
  name: z
    .string("Enter the customer's name.")
    .trim()
    .transform((name) => name.replace(/\s+/g, " "))
    .pipe(
      z
        .string()
        .min(1, "Enter the customer's name.")
        .max(MAX_CUSTOMER_NAME_LENGTH, `Use at most ${MAX_CUSTOMER_NAME_LENGTH} characters.`)
        // Names are printed on invoices, so keep control characters out.
        .refine((name) => !/\p{Cc}/u.test(name), "Remove unusual characters from the name."),
    ),
  /** Optional: many customers only share a phone number. Paystack needs one to take a payment. */
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.")).nullish(),
  /** Kept as typed; only checked for looking like a phone number. */
  phone: z
    .string()
    .trim()
    .max(25, "Use at most 25 characters.")
    .regex(PHONE_PATTERN, "Enter a valid phone number.")
    .refine((phone) => phone.replace(/\D/g, "").length >= 9, "Enter the full phone number.")
    .nullish(),
});

export type CreateCustomerInput = z.input<typeof createCustomerSchema>;

export type CreateCustomer = (businessId: string, input: CreateCustomerInput) => Promise<StoredCustomer>;

/**
 * Adds a customer to a business.
 *
 * @throws ZodError for invalid input (routes validate first, so this is a backstop).
 * @throws CustomerEmailTakenError when the business already has a customer with the email.
 */
export function createCreateCustomer({ customers }: { readonly customers: CustomerStore }): CreateCustomer {
  return async (businessId, input) => {
    const { name, email, phone } = createCustomerSchema.parse(input);
    return customers.create({ businessId, name, email: email ?? null, phone: phone ?? null });
  };
}
