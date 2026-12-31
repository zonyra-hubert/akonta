import { PaystackError } from "@akonta/paystack";
import type { ErrorRequestHandler } from "express";
import { HttpError } from "../http/errors.js";
import type { Logger } from "../observability/logger.js";
import { requestLogger } from "../observability/request-context.js";
import { PaystackConnectionError } from "./connection-service.js";

/**
 * Translates Paystack failures into HTTP errors for the routes that talk to Paystack.
 *
 * - Merchant mistakes (bad or live keys) are 422 with a message they can act on.
 * - Not being connected is a 409: the request is fine, the business is not ready.
 * - Paystack being down is a 503, because retrying later can work; anything else Paystack
 *   refused is a 502, since it is an upstream failure rather than the caller's fault.
 */
export const paystackErrorMapper: ErrorRequestHandler = (error, _req, res, next) => {
  next(toHttpError(error, requestLogger(res)));
};

function toHttpError(error: unknown, log: Logger): unknown {
  if (error instanceof PaystackConnectionError) {
    if (error.code === "NOT_CONNECTED") {
      return new HttpError(409, "PAYSTACK_NOT_CONNECTED", error.message);
    }
    return new HttpError(422, error.code, error.message);
  }
  if (error instanceof PaystackError) {
    if (error.code === "UNAVAILABLE") {
      log.warn({ reason: error.message }, "Paystack unavailable");
      return new HttpError(503, "PAYSTACK_UNAVAILABLE", "Paystack is not responding. Try again in a minute.");
    }
    // Log the upstream detail for us; the client gets a stable, generic message.
    log.error({ err: error }, "Paystack refused a request");
    return new HttpError(502, "PAYSTACK_ERROR", "Paystack could not complete the request.");
  }
  return error;
}
