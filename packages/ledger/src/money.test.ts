import { describe, expect, it } from "vitest";
import { MAX_LINE_PESEWAS, formatGhs, isValidLineAmount, sumPesewas } from "./money.js";

describe("isValidLineAmount", () => {
  it.each([1, 100, 123_456, MAX_LINE_PESEWAS])("accepts %d", (amount) => {
    expect(isValidLineAmount(amount)).toBe(true);
  });

  it.each([0, -1, 1.5, 0.1, MAX_LINE_PESEWAS + 1, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects %d",
    (amount) => {
      expect(isValidLineAmount(amount)).toBe(false);
    },
  );
});

describe("sumPesewas", () => {
  it("returns 0 for no amounts", () => {
    expect(sumPesewas([])).toBe(0);
  });

  it("adds integers exactly where floats would drift", () => {
    // 0.1 + 0.2 !== 0.3 in floats; 10 + 20 pesewas is always 30.
    expect(sumPesewas([10, 20])).toBe(30);
    expect(sumPesewas(Array.from({ length: 1_000 }, () => 1))).toBe(1_000);
  });

  it("accepts any iterable", () => {
    expect(sumPesewas(new Set([100, 250]))).toBe(350);
  });

  it("rejects fractional amounts", () => {
    expect(() => sumPesewas([100, 0.5])).toThrow(RangeError);
  });

  it("rejects totals beyond the safe integer range", () => {
    expect(() => sumPesewas([Number.MAX_SAFE_INTEGER, 1])).toThrow(/safe integer/);
  });
});

describe("formatGhs", () => {
  it.each([
    [0, "GHS 0.00"],
    [5, "GHS 0.05"],
    [100, "GHS 1.00"],
    [123_456, "GHS 1,234.56"],
    [100_000_000, "GHS 1,000,000.00"],
    [-2_550, "-GHS 25.50"],
  ])("formats %d as %s", (pesewas, expected) => {
    expect(formatGhs(pesewas)).toBe(expected);
  });

  it("rejects non-integers", () => {
    expect(() => formatGhs(12.5)).toThrow(RangeError);
  });
});
