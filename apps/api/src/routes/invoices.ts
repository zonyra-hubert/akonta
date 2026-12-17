import { Router, type ErrorRequestHandler } from "express";
import { businessAuth } from "../auth/authenticate.js";
import { HttpError, parseOrThrow } from "../http/errors.js";
import { createInvoiceSchema, type CreateInvoice } from "../invoices/create-invoice.js";
import { InvoiceError, type InvoiceErrorCode } from "../invoices/errors.js";
import type { StoredInvoice } from "../invoices/invoice-store.js";
import { createPaymentLinkSchema, type CreatePaymentLink } from "../invoices/payment-link.js";
import { paystackErrorMapper } from "../paystack/http.js";

export interface InvoiceRouteDependencies {
  readonly createInvoice: CreateInvoice;
  readonly createPaymentLink: CreatePaymentLink;
}

/**
 * `/v1/invoices`.
 *
 * - `POST / { customerId, amountPesewas, description?, dueDate? }` issues an invoice and returns
 *   `201 { invoice }`. It works without Paystack; only taking the payment needs it.
 * - `POST /:invoiceId/payment-link { email? }` returns `200 { paymentLink }`: the invoice's one
 *   unpaid Paystack checkout, created on first use. Safe to repeat, hence never a 201.
 */
export function createInvoicesRouter({ createInvoice, createPaymentLink }: InvoiceRouteDependencies): Router {
  const router = Router();

  router.post("/", async (req, res) => {
    const { businessId } = businessAuth(res);
    const input = parseOrThrow(createInvoiceSchema, req.body);
    res.status(201).json({ invoice: toInvoiceView(await createInvoice(businessId, input)) });
  });

  router.post("/:invoiceId/payment-link", async (req, res) => {
    const { businessId } = businessAuth(res);
    const input = parseOrThrow(createPaymentLinkSchema, req.body ?? {});
    res.json({ paymentLink: await createPaymentLink(businessId, req.params.invoiceId, input) });
  });

  router.use(invoiceErrorMapper);
  router.use(paystackErrorMapper);
  return router;
}

/** An invoice as JSON: lower-case status, and the due date as a plain calendar date. */
function toInvoiceView(invoice: StoredInvoice) {
  return {
    id: invoice.id,
    number: invoice.number,
    status: invoice.status.toLowerCase(),
    customerId: invoice.customerId,
    description: invoice.description,
    amountPesewas: invoice.amountPesewas,
    amountPaidPesewas: invoice.amountPaidPesewas,
    currency: invoice.currency,
    dueDate: invoice.dueDate?.toISOString().slice(0, 10) ?? null,
    issuedAt: invoice.issuedAt.toISOString(),
  };
}

const ERROR_STATUS: Readonly<Record<InvoiceErrorCode, number>> = {
  CUSTOMER_NOT_FOUND: 422,
  INVOICE_NOT_FOUND: 404,
  INVOICE_NOT_PAYABLE: 409,
  PAYER_EMAIL_REQUIRED: 422,
};

const invoiceErrorMapper: ErrorRequestHandler = (error, _req, _res, next) => {
  next(error instanceof InvoiceError ? new HttpError(ERROR_STATUS[error.code], error.code, error.message) : error);
};
