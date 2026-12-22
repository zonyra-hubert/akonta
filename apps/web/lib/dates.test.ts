import { afterEach, describe, expect, it, vi } from "vitest";
import { formatCalendarDate, formatDateTime, formatRecent, formatTime, isoDay } from "./dates";

const NOW = new Date("2026-12-16T14:00:00.000Z");

describe("formatDateTime", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("shows the date and the 24-hour time", () => {
    expect(formatDateTime(new Date("2026-12-16T09:05:00.000Z"))).toBe("16 Dec 2026, 09:05");
  });

  it("uses Accra time even on a server somewhere else", async () => {
    vi.stubEnv("TZ", "Asia/Tokyo");
    vi.resetModules();
    const dates = await import("./dates");
    expect(dates.formatDateTime(new Date("2026-12-16T23:30:00.000Z"))).toBe("16 Dec 2026, 23:30");
  });
});

describe("formatRecent", () => {
  it.each([
    ["2026-12-16T00:00:00.000Z", "Today, 00:00"],
    ["2026-12-15T23:59:00.000Z", "Yesterday, 23:59"],
    ["2026-12-14T23:59:00.000Z", "14 Dec, 23:59"],
    ["2026-01-03T18:00:00.000Z", "3 Jan, 18:00"],
    ["2025-12-31T18:00:00.000Z", "31 Dec 2025, 18:00"],
  ])("labels %s", (instant, label) => {
    expect(formatRecent(new Date(instant), NOW)).toBe(label);
  });

  it("calls 31 December yesterday on New Year's Day", () => {
    const newYear = new Date("2027-01-01T08:00:00.000Z");
    expect(formatRecent(new Date("2026-12-31T20:00:00.000Z"), newYear)).toBe("Yesterday, 20:00");
  });
});

describe("calendar dates", () => {
  it("reads today's date in Ghana", () => {
    expect(isoDay(new Date("2026-12-31T23:59:59.999Z"))).toBe("2026-12-31");
    expect(isoDay(new Date("2027-01-01T00:00:00.000Z"))).toBe("2027-01-01");
  });

  it("formats a day without moving it", () => {
    expect(formatCalendarDate("2026-12-31")).toBe("31 Dec 2026");
    expect(formatCalendarDate("2027-01-01")).toBe("1 Jan 2027");
  });
});

describe("formatTime", () => {
  it("shows the time of day in Ghana, on a 24-hour clock", () => {
    expect(formatTime(new Date("2026-12-22T14:45:00.000Z"))).toBe("14:45");
    expect(formatTime(new Date("2026-12-22T09:05:00.000Z"))).toBe("09:05");
  });
});
