import { z } from "zod";
import { cedisAmountField } from "@/lib/money";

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

/** The "try a test payment" form: a cedi amount and who pays. */
export const testPaymentFormSchema = z.object({
  amount: cedisAmountField("The smallest payment is GHS 0.10."),
  email: z
    .string({ error: "Enter the payer's email." })
    .trim()
    .toLowerCase()
    .pipe(z.email("Enter a valid email address.")),
});
export type TestPaymentForm = z.output<typeof testPaymentFormSchema>;
