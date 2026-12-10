import { describe, expect, it } from "vitest";
import { ApiError } from "./client";
import { formStateFromApiError } from "./form-errors";

interface PaymentForm {
  amount: number;
  email: string;
}

describe("formStateFromApiError", () => {
  it("puts validation messages on the matching form fields", () => {
    const error = new ApiError(400, "VALIDATION_FAILED", "The request is invalid.", {
      amountPesewas: ["Amount is too large."],
      email: ["Enter the payer's email address."],
    });
    expect(formStateFromApiError<PaymentForm>(error, { amountPesewas: "amount" })).toEqual({
      fieldErrors: { amount: ["Amount is too large."], email: ["Enter the payer's email address."] },
      formError: undefined,
    });
  });

  it("falls back to the message when a validation error names no field", () => {
    const error = new ApiError(400, "VALIDATION_FAILED", "The request is invalid.");
    expect(formStateFromApiError(error)).toEqual({ fieldErrors: {}, formError: "The request is invalid." });
  });

  it.each([
    [422, "KEY_REJECTED", "Paystack did not accept that secret key."],
    [409, "PAYSTACK_NOT_CONNECTED", "Connect Paystack before taking payments."],
    [503, "PAYSTACK_UNAVAILABLE", "Paystack is not responding. Try again in a minute."],
  ])("shows the API's message for %i %s", (status, code, message) => {
    expect(formStateFromApiError(new ApiError(status, code, message))).toEqual({ formError: message });
  });

  it.each([
    [500, "INTERNAL_ERROR"],
    [502, "PAYSTACK_ERROR"],
    [0, "NETWORK_ERROR"],
    [401, "TOKEN_EXPIRED"],
  ])("hides details of %i %s behind a generic message", (status, code) => {
    expect(formStateFromApiError(new ApiError(status, code, "internal detail"))).toEqual({
      formError: "Something went wrong on our side. Please try again.",
    });
  });

  it("rethrows anything that is not an ApiError", () => {
    const bug = new TypeError("undefined is not a function");
    expect(() => formStateFromApiError(bug)).toThrow(bug);
  });
});
