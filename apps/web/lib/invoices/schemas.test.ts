import { describe, expect, it } from "vitest";
import { invoiceFormSchema, paymentLinkFormSchema } from "./schemas";

describe("invoiceFormSchema", () => {
  it("converts the amount to pesewas and keeps the date as a calendar date", () => {
    expect(
      invoiceFormSchema.parse({
        customerId: "cus_1",
        amount: "1,250.50",
        description: " Catering ",
        dueDate: "2026-12-31",
      }),
    ).toEqual({ customerId: "cus_1", amount: 125_050, description: "Catering", dueDate: "2026-12-31" });
  });

  it("drops the optional fields when left empty", () => {
    expect(invoiceFormSchema.parse({ customerId: "cus_1", amount: "5", description: " ", dueDate: "" })).toEqual({
      customerId: "cus_1",
      amount: 500,
    });
  });

  it.each([
    [{ customerId: "" }, "Choose a customer."],
    [{ amount: "0.05" }, "The smallest invoice is GHS 0.10."],
    [{ dueDate: "31/12/2026" }, "Choose a valid date."],
    [{ description: "x".repeat(201) }, "Use at most 200 characters."],
  ])("rejects %j", (overrides, message) => {
    const result = invoiceFormSchema.safeParse({ customerId: "cus_1", amount: "5", ...overrides });
    expect(result.error?.issues.map((issue) => issue.message)).toEqual([message]);
  });
});

describe("paymentLinkFormSchema", () => {
  it("accepts no email field, but not a blank one", () => {
    expect(paymentLinkFormSchema.parse({})).toEqual({});
    expect(paymentLinkFormSchema.safeParse({ email: "" }).success).toBe(false);
    expect(paymentLinkFormSchema.parse({ email: " Esi@Example.com" })).toEqual({ email: "esi@example.com" });
  });
});
