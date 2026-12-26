import { describe, expect, it } from "vitest";
import { PaystackError } from "./errors.js";
import { formatMoney, isoDate, money, optionalMoney } from "./format.js";
import { errorResult, jsonResult } from "./results.js";

describe("formatMoney", () => {
  it.each([
    [0, "GHS 0.00"],
    [5, "GHS 0.05"],
    [2_500, "GHS 25.00"],
    [123_456, "GHS 1,234.56"],
    [100_000_000_00, "GHS 100,000,000.00"],
    [-1_999, "-GHS 19.99"],
  ])("formats %i minor units as %s", (minor, text) => {
    expect(formatMoney(minor, "GHS")).toBe(text);
  });

  it("uses the currency it is given", () => {
    expect(formatMoney(150_000, "NGN")).toBe("NGN 1,500.00");
  });

  it.each([1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53])("refuses %s", (minor) => {
    expect(() => formatMoney(minor, "GHS")).toThrow(RangeError);
  });
});

describe("money helpers", () => {
  it("pairs the exact amount with its text", () => {
    expect(money(488, "GHS")).toEqual({ minor: 488, currency: "GHS", formatted: "GHS 4.88" });
    expect(optionalMoney(null, "GHS")).toBeNull();
    expect(optionalMoney(0, "GHS")).toEqual({ minor: 0, currency: "GHS", formatted: "GHS 0.00" });
  });

  it("writes dates as UTC ISO strings", () => {
    expect(isoDate(new Date("2026-12-11T10:15:22Z"))).toBe("2026-12-11T10:15:22.000Z");
    expect(isoDate(null)).toBeNull();
  });
});

describe("jsonResult", () => {
  it("returns the same data as structured content and JSON text", () => {
    const result = jsonResult({ count: 2 });
    expect(result.structuredContent).toEqual({ count: 2 });
    expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual({ count: 2 });
    expect(result.isError).toBeUndefined();
  });
});

describe("errorResult", () => {
  const textOf = (error: unknown) => (errorResult(error).content[0] as { text: string }).text;

  it("explains Paystack failures without Paystack's own text", () => {
    const result = errorResult(new PaystackError("AUTHENTICATION_FAILED", "Invalid key sk_test_abc", 401));
    expect(result.isError).toBe(true);
    expect(textOf(new PaystackError("AUTHENTICATION_FAILED", "Invalid key sk_test_abc", 401))).not.toContain("sk_test");
    expect(textOf(new PaystackError("NOT_FOUND", "Transaction not found", 404))).toContain("no record");
    expect(textOf(new PaystackError("RATE_LIMITED", "slow down", 429))).toContain("Wait");
  });

  it("passes our own input errors through", () => {
    expect(textOf(new RangeError("from must not be after to"))).toBe("from must not be after to");
  });

  it("hides unexpected errors behind a generic message", () => {
    const text = textOf(new Error("connect ECONNREFUSED 10.0.0.1 with Bearer sk_test_secret"));
    expect(text).not.toContain("ECONNREFUSED");
    expect(text).not.toContain("sk_test");
  });
});
