import { z } from "zod";

/**
 * The "add a customer" form. Blank optional fields are dropped rather than sent as "". The API
 * owns the detailed rules (phone format, unique email) and its messages are shown per field.
 */
export const customerFormSchema = z.object({
  name: z.string({ error: "Enter the customer's name." }).trim().min(1, "Enter the customer's name."),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .optional()
    .transform((value) => value || undefined)
    .pipe(z.email("Enter a valid email address.").optional()),
  phone: z
    .string()
    .trim()
    .optional()
    .transform((value) => value || undefined),
});
export type CustomerForm = z.output<typeof customerFormSchema>;
