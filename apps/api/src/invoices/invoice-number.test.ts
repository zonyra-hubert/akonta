import { describe, expect, it } from "vitest";
import { formatInvoiceNumber } from "./invoice-number.js";

describe("formatInvoiceNumber", () => {
  it.each([
    [1, "INV-0001"],
    [42, "INV-0042"],
    [9_999, "INV-9999"],
    [10_000, "INV-10000"],
  ])("formats %i as %s", (sequence, expected) => {
    expect(formatInvoiceNumber(sequence)).toBe(expected);
  });

  it.each([0, -1, 1.5, Number.NaN])("refuses %s", (sequence) => {
    expect(() => formatInvoiceNumber(sequence)).toThrow(RangeError);
  });
});
