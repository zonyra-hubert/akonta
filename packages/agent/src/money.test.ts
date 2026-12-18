import { describe, expect, it } from "vitest";
import { cediAmountSchema, cedisToPesewas, money, moneySchema } from "./money.js";

describe("cedisToPesewas", () => {
  it.each([
    [150, 15_000],
    [19.99, 1_999],
    [0.1, 10],
    [0.29, 29],
    [1_234.56, 123_456],
    [0, 0],
    [-2.5, -250],
  ])("turns GHS %d into %d pesewas", (cedis, pesewas) => {
    expect(cedisToPesewas(cedis)).toBe(pesewas);
  });

  it("never answers negative zero", () => {
    expect(Object.is(cedisToPesewas(-0), 0)).toBe(true);
  });

  it.each([0.001, 19.999, 1.005])("refuses fractions of a pesewa in %d", (cedis) => {
    expect(() => cedisToPesewas(cedis)).toThrow(/two decimal places/);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY])("refuses %d", (cedis) => {
    expect(() => cedisToPesewas(cedis)).toThrow(RangeError);
  });
});

describe("cediAmountSchema", () => {
  it("parses cedis into pesewas", () => {
    expect(cediAmountSchema.parse(250.5)).toBe(25_050);
  });

  it.each([0, -10, 0.005, 21_474_836.48])("rejects %d", (cedis) => {
    expect(cediAmountSchema.safeParse(cedis).success).toBe(false);
  });

  it("accepts the largest amount a ledger line can hold", () => {
    expect(cediAmountSchema.parse(21_474_836.47)).toBe(2_147_483_647);
  });

  it("explains a fractional pesewa", () => {
    const result = cediAmountSchema.safeParse(10.123);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe("must have at most two decimal places");
  });
});

describe("money", () => {
  it("reports pesewas alongside the cedi text", () => {
    expect(money(123_456)).toEqual({ pesewas: 123_456, formatted: "GHS 1,234.56" });
    expect(money(-500)).toEqual({ pesewas: -500, formatted: "-GHS 5.00" });
  });

  it("passes its own schema", () => {
    expect(moneySchema.safeParse(money(9_805)).success).toBe(true);
  });

  it("is rejected when the text disagrees with the figure", () => {
    const result = moneySchema.safeParse({ pesewas: 9_805, formatted: "GHS 9,805.00" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["formatted"]);
  });

  it("is rejected for fractions of a pesewa", () => {
    expect(moneySchema.safeParse({ pesewas: 10.5, formatted: "GHS 0.10" }).success).toBe(false);
  });
});
