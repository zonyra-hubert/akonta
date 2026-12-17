export type InvoiceErrorCode =
  /** The customer does not exist, or belongs to another business. */
  | "CUSTOMER_NOT_FOUND"
  /** The invoice does not exist, or belongs to another business. */
  | "INVOICE_NOT_FOUND"
  /** Only an OPEN invoice can be paid. */
  | "INVOICE_NOT_PAYABLE"
  /** Paystack needs an email, and neither the customer nor the request has one. */
  | "PAYER_EMAIL_REQUIRED";

/** An invoice request that is well-formed but cannot be carried out. The message is for the owner. */
export class InvoiceError extends Error {
  constructor(
    readonly code: InvoiceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "InvoiceError";
  }
}
