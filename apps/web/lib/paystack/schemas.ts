import { z } from "zod";

/**
 * Turns a cedi amount typed by a person ("25", "25.5", "1,250.00") into integer pesewas
 * using string arithmetic, so no floating-point value ever stands in for money.
 * Returns null for anything that is not a plain non-negative amount with at most two
 * decimal places.
 */
export function parseCedisToPesewas(input: string): number | null {
  const cleaned = input.trim().replace(/^GH(S|₵)\s*/i, "").replace(/,/g, "");
  const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) return null;
  const [, cedis, fraction = ""] = match;
  return Number(cedis) * 100 + Number(fraction.padEnd(2, "0"));
}

/** The connect form. Format and mode are checked by the API, which owns the rules. */
export const connectPaystackFormSchema = z.object({
  secretKey: z.string({ error: "Enter your test secret key." }).trim().min(1, "Enter your test secret key."),
  publicKey: z
    .string()
    .trim()
    .optional()
    .transform((value) => value || undefined),
});
export type ConnectPaystackForm = z.output<typeof connectPaystackFormSchema>;

/** The smallest test payment we let owners start (GHS 0.10). */
const MIN_TEST_PAYMENT_PESEWAS = 10;

/** The "try a test payment" form: a cedi amount and who pays. */
export const testPaymentFormSchema = z.object({
  amount: z
    .string({ error: "Enter an amount in cedis." })
    .transform((value, ctx) => {
      const pesewas = parseCedisToPesewas(value);
      if (pesewas === null) {
        ctx.addIssue({ code: "custom", message: "Enter an amount like 25 or 25.50." });
        return z.NEVER;
      }
      return pesewas;
    })
    .pipe(z.number().min(MIN_TEST_PAYMENT_PESEWAS, "The smallest payment is GHS 0.10.")),
  email: z
    .string({ error: "Enter the payer's email." })
    .trim()
    .toLowerCase()
    .pipe(z.email("Enter a valid email address.")),
});
export type TestPaymentForm = z.output<typeof testPaymentFormSchema>;
