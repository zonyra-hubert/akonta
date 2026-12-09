import { z } from "zod";

/** Currencies a business can choose. Ghana cedi only for now. */
export const SUPPORTED_CURRENCIES = ["GHS"] as const;
export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];

export const businessNameSchema = z
  .string({ error: "Enter your business name." })
  .trim()
  // Collapse runs of whitespace so "Ama's   Kitchen" is stored as "Ama's Kitchen".
  .transform((value) => value.replace(/\s+/g, " "))
  .pipe(
    z
      .string()
      .min(2, "Use at least 2 characters.")
      .max(80, "Use at most 80 characters.")
      .refine((value) => /\p{L}|\p{N}/u.test(value), "Include at least one letter or number.")
      // Names appear on invoices and receipts, so keep control characters out.
      .refine((value) => !/\p{Cc}/u.test(value), "Remove unusual characters from the name."),
  );

/** The onboarding form: everything needed to open a business's books. */
export const createBusinessSchema = z.object({
  name: businessNameSchema,
  currency: z.enum(SUPPORTED_CURRENCIES, { error: "Choose a supported currency." }).default("GHS"),
});
export type CreateBusinessInput = z.output<typeof createBusinessSchema>;
