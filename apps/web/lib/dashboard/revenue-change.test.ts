import { describe, expect, it } from "vitest";
import { compareRevenue } from "./revenue-change";

describe("compareRevenue", () => {
  it.each([
    [12_500, 10_000, { kind: "up", percent: 25 }],
    [7_500, 10_000, { kind: "down", percent: 25 }],
    [30_000, 10_000, { kind: "up", percent: 200 }],
    [0, 10_000, { kind: "down", percent: 100 }],
    [10_000, 10_000, { kind: "same" }],
  ])("%i against %i", (current, previous, expected) => {
    expect(compareRevenue(current, previous)).toEqual(expected);
  });

  it("keeps the direction of a change too small to round to 1%", () => {
    expect(compareRevenue(100_001, 100_000)).toEqual({ kind: "up", percent: 0 });
    expect(compareRevenue(99_999, 100_000)).toEqual({ kind: "down", percent: 0 });
  });

  it("goes past 100% down when refunds outweigh today's sales", () => {
    expect(compareRevenue(-5_000, 10_000)).toEqual({ kind: "down", percent: 150 });
  });

  it.each([
    [5_000, 0],
    [0, 0],
    [5_000, -2_000],
  ])("gives no percentage for %i against %i", (current, previous) => {
    expect(compareRevenue(current, previous)).toEqual({ kind: "no-baseline" });
  });
});
