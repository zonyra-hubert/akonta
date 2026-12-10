import { Router } from "express";
import { businessAuth } from "../auth/authenticate.js";
import { parseOrThrow } from "../http/errors.js";
import { initializePaymentSchema, type InitializePayment } from "../payments/initialize-payment.js";
import { paystackErrorMapper } from "../paystack/http.js";

/**
 * `/v1/payments`.
 *
 * - `POST /initialize { amountPesewas, email }` starts a Paystack checkout for the caller's
 *   business and returns `201 { payment }` with the URL to send the payer to.
 */
export function createPaymentsRouter(initializePayment: InitializePayment): Router {
  const router = Router();

  router.post("/initialize", async (req, res) => {
    const { businessId } = businessAuth(res);
    const input = parseOrThrow(initializePaymentSchema, req.body);
    res.status(201).json({ payment: await initializePayment(businessId, input) });
  });

  router.use(paystackErrorMapper);
  return router;
}
