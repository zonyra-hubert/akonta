import { describe, expect, it } from "vitest";
import { connectPaystackFormSchema, parseCedisToPesewas, testPaymentFormSchema } from "./schemas";

describe("parseCedisToPesewas", () => {
  it.each([
    ["25", 2_500],
    ["25.5", 2_550],
    ["25.50", 2_550],
    ["0.10", 10],
    ["0.07", 7],
    ["1,250.00", 125_000],
    [" GHS 12.34 ", 1_234],
    ["GH₵5", 500],
    ["99999999.99", 9_999_999_999],
  ])("parses %s as %i pesewas", (input, expected) => {
    expect(parseCedisToPesewas(input)).toBe(expected);
  });

  it("is exact where floats are not (0.29 * 100 = 28.999…)", () => {
    expect(parseCedisToPesewas("0.29")).toBe(29);
    expect(parseCedisToPesewas("1.15")).toBe(115);
  });

  it.each(["", "abc", "-5", "1.234", "1e3", ".5", "5.", "1 000", "123456789"])("rejects %j", (input) => {
    expect(parseCedisToPesewas(input)).toBeNull();
  });
});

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
