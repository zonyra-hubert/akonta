import type { DateRange } from "@akonta/ledger";
import { describe, expect, it } from "vitest";
import { PERIOD_KEYS, dashboardPeriods } from "./periods";

/** "from → to" in ISO form, so expectations read as a timeline. */
function span({ from, to }: DateRange): string {
  return `${from.toISOString()} → ${to.toISOString()}`;
}

function periodsAt(now: string) {
  return dashboardPeriods(new Date(now));
}

describe("dashboardPeriods", () => {
  it("runs each period from its start up to now", () => {
    // A Wednesday.
    const { today, week, month } = periodsAt("2026-12-16T14:30:00.000Z");
    expect(span(today.current)).toBe("2026-12-16T00:00:00.000Z → 2026-12-16T14:30:00.000Z");
    expect(span(week.current)).toBe("2026-12-14T00:00:00.000Z → 2026-12-16T14:30:00.000Z");
    expect(span(month.current)).toBe("2026-12-01T00:00:00.000Z → 2026-12-16T14:30:00.000Z");
  });

  it("compares with the same stretch of the period before", () => {
    const { today, week, month } = periodsAt("2026-12-16T14:30:00.000Z");
    expect(span(today.previous)).toBe("2026-12-15T00:00:00.000Z → 2026-12-15T14:30:00.000Z");
    expect(span(week.previous)).toBe("2026-12-07T00:00:00.000Z → 2026-12-09T14:30:00.000Z");
    expect(span(month.previous)).toBe("2026-11-01T00:00:00.000Z → 2026-11-16T14:30:00.000Z");
  });

  it.each([
    ["Monday", "2026-12-14T08:00:00.000Z"],
    ["Sunday", "2026-12-20T23:59:59.999Z"],
  ])("starts the week on Monday when today is %s", (_day, now) => {
    expect(periodsAt(now).week.current.from.toISOString()).toBe("2026-12-14T00:00:00.000Z");
  });

  it("starts empty periods at midnight on the first of a month", () => {
    const { today, month } = periodsAt("2026-12-01T00:00:00.000Z");
    expect(span(today.current)).toBe("2026-12-01T00:00:00.000Z → 2026-12-01T00:00:00.000Z");
    expect(span(month.previous)).toBe("2026-11-01T00:00:00.000Z → 2026-11-01T00:00:00.000Z");
  });

  it("stops a shorter previous month at its end", () => {
    const { month } = periodsAt("2026-03-31T12:00:00.000Z");
    expect(span(month.previous)).toBe("2026-02-01T00:00:00.000Z → 2026-03-01T00:00:00.000Z");
  });

  it("compares January with December of the year before", () => {
    const { month } = periodsAt("2027-01-02T06:00:00.000Z");
    expect(span(month.previous)).toBe("2026-12-01T00:00:00.000Z → 2026-12-02T06:00:00.000Z");
  });

  it("handles the leap day", () => {
    const { today } = periodsAt("2028-03-01T10:00:00.000Z");
    expect(span(today.previous)).toBe("2028-02-29T00:00:00.000Z → 2028-02-29T10:00:00.000Z");
  });

  it("never lets a previous period overlap the current one, on any day of a year", () => {
    for (let day = 0; day < 366; day += 1) {
      const periods = dashboardPeriods(new Date(Date.UTC(2028, 0, 1 + day, 23, 59, 59, 999)));
      for (const key of PERIOD_KEYS) {
        const { current, previous } = periods[key];
        expect(previous.from < previous.to && previous.to <= current.from && current.from < current.to).toBe(true);
      }
    }
  });
});
