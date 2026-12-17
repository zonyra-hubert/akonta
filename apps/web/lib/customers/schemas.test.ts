import { describe, expect, it } from "vitest";
import { customerFormSchema } from "./schemas";

describe("customerFormSchema", () => {
  it("tidies what was typed", () => {
    expect(customerFormSchema.parse({ name: " Esi ", email: " Esi@Example.com ", phone: " 024 123 4567 " })).toEqual({
      name: "Esi",
      email: "esi@example.com",
      phone: "024 123 4567",
    });
  });

  it("treats blank and missing contact details as not given", () => {
    const nothing = { name: "Esi", email: undefined, phone: undefined };
    expect(customerFormSchema.parse({ name: "Esi", email: "  ", phone: "" })).toEqual(nothing);
    expect(customerFormSchema.parse({ name: "Esi" })).toEqual(nothing);
  });

  it("needs a name and, if given, a real email", () => {
    const result = customerFormSchema.safeParse({ name: " ", email: "esi@" });
    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      "Enter the customer's name.",
      "Enter a valid email address.",
    ]);
  });
});
