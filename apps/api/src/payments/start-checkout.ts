import type { PaystackConnections } from "../paystack/connection-service.js";
import { generatePaymentReference } from "./reference.js";

/** What to collect, from whom, for which business. Amounts and emails are already validated. */
export interface CheckoutRequest {
  readonly businessId: string;
  readonly amountPesewas: number;
  readonly email: string;
  /** Where Paystack sends the payer afterwards (it appends `?reference=…`). */
  readonly callbackUrl: string;
  /** Extra details to show next to the payment in Paystack's own dashboard. */
  readonly metadata?: Readonly<Record<string, string>>;
}

/** A Paystack checkout nobody has seen yet: store it before showing anyone the URL. */
export interface StartedCheckout {
  readonly reference: string;
  /** Paystack's hosted checkout page; send the payer here. */
  readonly checkoutUrl: string;
  /** For Paystack's inline popup instead of a redirect. */
  readonly accessCode: string;
}

export type StartCheckout = (request: CheckoutRequest) => Promise<StartedCheckout>;

export interface StartCheckoutOptions {
  readonly connections: PaystackConnections;
  /** Injected for deterministic tests. */
  readonly generateReference?: () => string;
}

/**
 * Opens a Paystack checkout with the business's own key, under a fresh Akonta reference. Shared
 * by everything that takes a payment, so each checkout is tagged with its business the same way.
 *
 * Stores nothing. Callers record the payment first and reveal the URL second, so a payer can
 * never complete a checkout Akonta does not know about.
 *
 * @throws PaystackConnectionError NOT_CONNECTED, or PaystackError from Paystack.
 */
export function createStartCheckout({
  connections,
  generateReference = generatePaymentReference,
}: StartCheckoutOptions): StartCheckout {
  return async ({ businessId, amountPesewas, email, callbackUrl, metadata }) => {
    const client = await connections.clientFor(businessId);
    const checkout = await client.initializeTransaction({
      email,
      amountPesewas,
      reference: generateReference(),
      currency: "GHS",
      callbackUrl,
      // Echoed back on the webhook, which refuses events tagged with another business. Last, so
      // nothing in `metadata` can replace it.
      metadata: { ...metadata, akonta_business_id: businessId },
    });
    return {
      reference: checkout.reference,
      checkoutUrl: checkout.authorizationUrl,
      accessCode: checkout.accessCode,
    };
  };
}
