export type InvoiceErrorCode =
  /** The customer does not exist, or belongs to another business. */
  | "CUSTOMER_NOT_FOUND";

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
