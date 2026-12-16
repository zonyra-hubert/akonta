import { describe, expect, it } from "vitest";
import { assertDateRange, isWithin, type DateRange } from "./date-range.js";
import { InvalidDateRangeError, isLedgerError } from "./errors.js";

const range: DateRange = {
  from: new Date("2026-12-16T00:00:00.000Z"),
  to: new Date("2026-12-17T00:00:00.000Z"),
};

describe("assertDateRange", () => {
  it("accepts a forward range and an empty one", () => {
    expect(() => assertDateRange(range)).not.toThrow();
    expect(() => assertDateRange({ from: range.from, to: range.from })).not.toThrow();
  });

  it("rejects a backwards range, naming both ends", () => {
    const backwards = { from: range.to, to: range.from };
    expect(() => assertDateRange(backwards)).toThrow(/2026-12-17T00:00:00.000Z.*2026-12-16T00:00:00.000Z/);
  });

  it.each([
    ["from", { ...range, from: new Date("not a date") }],
    ["to", { ...range, to: new Date(Number.NaN) }],
  ])("rejects an invalid `%s`", (_end, invalid) => {
    expect(() => assertDateRange(invalid)).toThrow(InvalidDateRangeError);
  });

  it("throws a LedgerError with a stable code", () => {
    try {
      assertDateRange({ from: range.to, to: range.from });
      expect.unreachable();
    } catch (error) {
      expect(isLedgerError(error) && error.code).toBe("INVALID_DATE_RANGE");
    }
  });
});

describe("isWithin", () => {
  it("includes the start and excludes the end", () => {
    expect(isWithin(range.from, range)).toBe(true);
    expect(isWithin(new Date(range.to.getTime() - 1), range)).toBe(true);
    expect(isWithin(range.to, range)).toBe(false);
    expect(isWithin(new Date(range.from.getTime() - 1), range)).toBe(false);
  });

  it("contains nothing when the range is empty", () => {
    expect(isWithin(range.from, { from: range.from, to: range.from })).toBe(false);
  });
});
