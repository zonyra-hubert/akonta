import { Router, type ErrorRequestHandler } from "express";
import { businessAuth } from "../auth/authenticate.js";
import { createCustomerSchema, type CreateCustomer } from "../customers/create-customer.js";
import { CustomerEmailTakenError, type StoredCustomer } from "../customers/customer-store.js";
import { HttpError, parseOrThrow } from "../http/errors.js";

/**
 * `/v1/customers`.
 *
 * - `POST / { name, email?, phone? }` adds a customer to the caller's business and returns
 *   `201 { customer }`, or 409 when the business already has one with that email.
 */
export function createCustomersRouter(createCustomer: CreateCustomer): Router {
  const router = Router();

  router.post("/", async (req, res) => {
    const { businessId } = businessAuth(res);
    const input = parseOrThrow(createCustomerSchema, req.body);
    res.status(201).json({ customer: toCustomerView(await createCustomer(businessId, input)) });
  });

  router.use(customerErrorMapper);
  return router;
}

function toCustomerView({ id, name, email, phone }: StoredCustomer) {
  return { id, name, email, phone };
}

const customerErrorMapper: ErrorRequestHandler = (error, _req, _res, next) => {
  next(error instanceof CustomerEmailTakenError ? new HttpError(409, "CUSTOMER_EMAIL_TAKEN", error.message) : error);
};
