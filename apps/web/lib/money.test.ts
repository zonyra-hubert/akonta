import { describe, expect, it } from "vitest";
import { cedisAmountField, parseCedisToPesewas } from "./money";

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

describe("cedisAmountField", () => {
  const field = cedisAmountField("The smallest invoice is GHS 0.10.");

  it("turns cedis as typed into pesewas", () => {
    expect(field.parse("1,250.50")).toBe(125_050);
    expect(field.parse("0.10")).toBe(10);
  });

  it.each([
    [undefined, "Enter an amount in cedis."],
    ["", "Enter an amount like 25 or 25.50."],
    ["twenty", "Enter an amount like 25 or 25.50."],
    ["0.09", "The smallest invoice is GHS 0.10."],
    ["0", "The smallest invoice is GHS 0.10."],
  ])("explains what is wrong with %j", (input, message) => {
    expect(field.safeParse(input).error?.issues[0]?.message).toBe(message);
  });
});
