import { MAX_TRANSACTION_PESEWAS } from "@akonta/paystack";
import { z } from "zod";
import type { PaystackConnections } from "../paystack/connection-service.js";
import type { PaymentStore } from "./payment-store.js";
import { generatePaymentReference } from "./reference.js";

/** A floor that keeps out zero and token charges; Paystack applies its own minimum too. */
export const MIN_PAYMENT_PESEWAS = 10;

export const initializePaymentSchema = z.object({
  /** Whole pesewas. A float (e.g. 12.5 cedis sent as 1250.5) is rejected, never rounded. */
  amountPesewas: z
    .number()
    .int("Amount must be a whole number of pesewas.")
    .min(MIN_PAYMENT_PESEWAS, "The smallest payment is GHS 0.10.")
    .max(MAX_TRANSACTION_PESEWAS, "Amount is too large."),
  /** Paystack needs an email for every payer; it sends them the receipt. */
  email: z.string().trim().toLowerCase().pipe(z.email("Enter the payer's email address.")),
});

export type InitializePaymentInput = z.input<typeof initializePaymentSchema>;

export interface InitializedPayment {
  readonly paymentId: string;
  readonly reference: string;
  readonly status: "pending";
  readonly amountPesewas: number;
  readonly currency: "GHS";
  /** Paystack's hosted checkout page; send the payer here. */
  readonly checkoutUrl: string;
  /** For Paystack's inline popup instead of a redirect. */
  readonly accessCode: string;
}

export interface InitializePaymentOptions {
  readonly connections: PaystackConnections;
  readonly payments: PaymentStore;
  /** Where Paystack sends the payer after checkout (it appends `?reference=…`). */
  readonly callbackUrl: string;
  /** Injected for deterministic tests. */
  readonly generateReference?: () => string;
}

export type InitializePayment = (
  businessId: string,
  input: InitializePaymentInput,
) => Promise<InitializedPayment>;

/**
 * Starts a Paystack payment for a business and records it as PENDING.
 *
 * Order matters: Paystack is called first and the row is written only once a checkout
 * exists. A Paystack failure therefore leaves no half-made payment behind, and a payer can
 * never complete a checkout whose reference we have not stored, because they only see the
 * URL after the insert succeeds. Settlement is not decided here: the webhook (day 6) moves
 * the payment to SUCCESS or FAILED, and only then is anything posted to the ledger.
 *
 * @throws ZodError for invalid input (routes validate first, so this is a backstop).
 * @throws PaystackConnectionError NOT_CONNECTED, or PaystackError from Paystack.
 */
export function createInitializePayment({
  connections,
  payments,
  callbackUrl,
  generateReference = generatePaymentReference,
}: InitializePaymentOptions): InitializePayment {
  return async (businessId, input) => {
    const { amountPesewas, email } = initializePaymentSchema.parse(input);
    const client = await connections.clientFor(businessId);
    const reference = generateReference();

    const checkout = await client.initializeTransaction({
      email,
      amountPesewas,
      reference,
      currency: "GHS",
      callbackUrl,
      // Echoed back on the webhook so it can find the business without trusting the payer.
      metadata: { akonta_business_id: businessId },
    });

    const payment = await payments.createPending({
      businessId,
      reference: checkout.reference,
      amountPesewas,
      currency: "GHS",
      payerEmail: email,
      checkoutUrl: checkout.authorizationUrl,
    });

    return {
      paymentId: payment.id,
      reference: payment.reference,
      status: "pending",
      amountPesewas: payment.amountPesewas,
      currency: "GHS",
      checkoutUrl: checkout.authorizationUrl,
      accessCode: checkout.accessCode,
    };
  };
}
