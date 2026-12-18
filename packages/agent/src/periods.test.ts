import { describe, expect, it } from "vitest";
import { z } from "zod";
import { calendarDateSchema, periodFields, refinePeriod, resolvePeriod, type PeriodInput } from "./periods.js";

// A Friday afternoon in Accra.
const NOW = new Date("2026-12-18T14:30:00.000Z");

function resolved(input: PeriodInput, now = NOW) {
  const { range, firstDay, lastDay } = resolvePeriod(input, now);
  return { from: range.from.toISOString(), to: range.to.toISOString(), firstDay, lastDay };
}

describe("resolvePeriod", () => {
  it.each([
    ["today", "2026-12-18T00:00:00.000Z", NOW.toISOString(), "2026-12-18", "2026-12-18"],
    ["yesterday", "2026-12-17T00:00:00.000Z", "2026-12-18T00:00:00.000Z", "2026-12-17", "2026-12-17"],
    ["this_week", "2026-12-14T00:00:00.000Z", NOW.toISOString(), "2026-12-14", "2026-12-18"],
    ["last_week", "2026-12-07T00:00:00.000Z", "2026-12-14T00:00:00.000Z", "2026-12-07", "2026-12-13"],
    ["this_month", "2026-12-01T00:00:00.000Z", NOW.toISOString(), "2026-12-01", "2026-12-18"],
    ["last_month", "2026-11-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z", "2026-11-01", "2026-11-30"],
    ["this_year", "2026-01-01T00:00:00.000Z", NOW.toISOString(), "2026-01-01", "2026-12-18"],
    ["last_7_days", "2026-12-12T00:00:00.000Z", NOW.toISOString(), "2026-12-12", "2026-12-18"],
    ["last_30_days", "2026-11-19T00:00:00.000Z", NOW.toISOString(), "2026-11-19", "2026-12-18"],
  ] as const)("pins %s", (period, from, to, firstDay, lastDay) => {
    expect(resolved({ period })).toEqual({ from, to, firstDay, lastDay });
  });

  it("starts the week on Monday, even on a Sunday", () => {
    const sunday = new Date("2026-12-20T10:00:00.000Z");
    expect(resolved({ period: "this_week" }, sunday).firstDay).toBe("2026-12-14");
  });

  it("treats Monday as the first day of its own week", () => {
    const monday = new Date("2026-12-14T08:00:00.000Z");
    expect(resolved({ period: "this_week" }, monday).firstDay).toBe("2026-12-14");
    expect(resolved({ period: "last_week" }, monday).firstDay).toBe("2026-12-07");
  });

  it("rolls last month back over the new year", () => {
    const january = new Date("2027-01-05T09:00:00.000Z");
    expect(resolved({ period: "last_month" }, january)).toMatchObject({ firstDay: "2026-12-01", lastDay: "2026-12-31" });
  });

  it("knows how long February is", () => {
    const march = new Date("2028-03-02T09:00:00.000Z");
    expect(resolved({ period: "last_month" }, march).lastDay).toBe("2028-02-29");
  });

  it("covers a custom period's last day in full", () => {
    expect(resolved({ period: "custom", from: "2026-11-03", to: "2026-11-05" })).toEqual({
      from: "2026-11-03T00:00:00.000Z",
      to: "2026-11-06T00:00:00.000Z",
      firstDay: "2026-11-03",
      lastDay: "2026-11-05",
    });
  });

  it("runs a custom period with no end up to now", () => {
    expect(resolved({ period: "custom", from: "2026-12-10" })).toMatchObject({
      to: NOW.toISOString(),
      lastDay: "2026-12-18",
    });
  });

  it("allows a single-day custom period", () => {
    expect(resolved({ period: "custom", from: "2026-12-01", to: "2026-12-01" })).toMatchObject({
      firstDay: "2026-12-01",
      lastDay: "2026-12-01",
    });
  });

  it("reports today as one day at the stroke of midnight, when it is still empty", () => {
    const midnight = new Date("2026-12-18T00:00:00.000Z");
    expect(resolved({ period: "today" }, midnight)).toMatchObject({ firstDay: "2026-12-18", lastDay: "2026-12-18" });
  });

  it("refuses a custom period with no start", () => {
    expect(() => resolvePeriod({ period: "custom" }, NOW)).toThrow(RangeError);
  });
});

describe("calendarDateSchema", () => {
  it.each(["2026-12-18", "2028-02-29"])("accepts %s", (value) => {
    expect(calendarDateSchema.safeParse(value).success).toBe(true);
  });

  it.each(["2026-02-30", "2027-02-29", "2026-13-01", "18/12/2026", "2026-12-18T00:00:00Z", ""])(
    "rejects %j",
    (value) => {
      expect(calendarDateSchema.safeParse(value).success).toBe(false);
    },
  );
});

describe("refinePeriod", () => {
  const schema = z.object(periodFields).superRefine(refinePeriod);

  function issues(input: unknown) {
    const result = schema.safeParse(input);
    return result.success ? [] : result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  }

  it("accepts a named period on its own", () => {
    expect(issues({ period: "last_week" })).toEqual([]);
  });

  it("accepts a custom period with dates in order", () => {
    expect(issues({ period: "custom", from: "2026-12-01", to: "2026-12-05" })).toEqual([]);
  });

  it("requires from with a custom period", () => {
    expect(issues({ period: "custom", to: "2026-12-05" })).toEqual(["from: is required with period=custom"]);
  });

  it("refuses dates that run backwards", () => {
    expect(issues({ period: "custom", from: "2026-12-05", to: "2026-12-01" })).toEqual([
      "to: must not be before from (2026-12-05)",
    ]);
  });

  it("refuses dates alongside a named period, rather than silently ignoring them", () => {
    expect(issues({ period: "this_month", from: "2026-12-01", to: "2026-12-05" })).toEqual([
      "from: only allowed with period=custom, not this_month",
      "to: only allowed with period=custom, not this_month",
    ]);
  });

  it("refuses a period it does not know", () => {
    expect(issues({ period: "last_quarter" })).toHaveLength(1);
  });
});
