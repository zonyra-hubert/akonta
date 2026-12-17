import { describe, expect, it } from "vitest";
import { connectPaystackFormSchema, testPaymentFormSchema } from "./schemas";

describe("testPaymentFormSchema", () => {
  it("converts the amount to pesewas and normalises the email", () => {
    expect(testPaymentFormSchema.parse({ amount: "12.50", email: " Ama@Example.COM " })).toEqual({
      amount: 1_250,
      email: "ama@example.com",
    });
  });

  it.each([
    [{ amount: "abc", email: "a@b.co" }, "amount", "Enter an amount like 25 or 25.50."],
    [{ amount: "0.05", email: "a@b.co" }, "amount", "The smallest payment is GHS 0.10."],
    [{ amount: "5", email: "nope" }, "email", "Enter a valid email address."],
    [{ email: "a@b.co" }, "amount", "Enter an amount in cedis."],
  ])("rejects %j with a message on %s", (input, field, message) => {
    const result = testPaymentFormSchema.safeParse(input);
    expect(result.success).toBe(false);
    expect(result.error?.issues.find((issue) => issue.path[0] === field)?.message).toBe(message);
  });
});

describe("connectPaystackFormSchema", () => {
  it("trims the keys and drops a blank public key", () => {
    expect(connectPaystackFormSchema.parse({ secretKey: " sk_test_abc ", publicKey: "  " })).toEqual({
      secretKey: "sk_test_abc",
      publicKey: undefined,
    });
  });

  it("requires a secret key", () => {
    expect(connectPaystackFormSchema.safeParse({ secretKey: "   " }).success).toBe(false);
  });
});
