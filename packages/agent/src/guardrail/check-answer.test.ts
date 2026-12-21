import { describe, expect, it } from "vitest";
import type { ToolResult } from "../toolbox.js";
import { money } from "../money.js";
import { checkAnswer } from "./check-answer.js";
import { collectEvidence } from "./evidence.js";

const NOW = new Date("2026-12-18T14:30:00.000Z");
const ok = (output: unknown): { result: ToolResult } => ({ result: { ok: true, tool: "test_tool", output } });

const REVENUE = ok({ period: "this_week", first_day: "2026-12-14", last_day: "2026-12-18", revenue: money(33_000) });
const INVOICES = ok({
  today: "2026-12-18",
  invoices: [
    { number: "INV-0001", customer: "Shop 24", due: money(50_000), due_date: "2026-12-10", days_overdue: 8 },
    { number: "INV-0002", customer: "Kofi Boateng", due: money(20_000), due_date: "2026-12-25", days_overdue: null },
  ],
  total_count: 3,
  total_due: money(82_000),
});
const PAYMENT = ok({ payments: [{ reference: "AKN-1001", amount: money(20_000), paid_at: "2026-12-15T10:05:00.000Z" }] });

const check = (answer: string, ...toolCalls: { result: ToolResult }[]) =>
  checkAnswer(answer, collectEvidence({ toolCalls, now: NOW }));

describe("checkAnswer", () => {
  it.each([
    ["the tool's own words", "You made GHS 330.00 this week."],
    ["the same amount written differently", "You made 330 cedis this week."],
    ["an amount without its currency", "This week's total: 330.00"],
    ["the days covered", "From Monday 14 December to Friday 18 December 2026 you made GHS 330.00."],
    ["the month and year", "So far in December 2026 you made GHS 330.00."],
    ["a bare year", "Your best week of 2026: GHS 330.00."],
    ["no figures at all", "Your sales look steady this week."],
  ])("passes %s", (_label, answer) => {
    expect(check(answer, REVENUE)).toEqual({ grounded: true, unsupported: [] });
  });

  it("passes counts, days overdue, names and references from a list", () => {
    const answer = [
      "Three invoices are unpaid, GHS 820.00 in all. The most urgent:",
      "1. **Shop 24** owes GHS 500.00 on INV-0001, 8 days overdue.",
      "2. Kofi Boateng owes GHS 200.00 on inv-0002, due 25 Dec.",
    ].join("\n");
    expect(check(answer, INVOICES)).toEqual({ grounded: true, unsupported: [] });
  });

  it("passes the time a payment arrived", () => {
    expect(check("AKN-1001 was paid at 10:05 on 15 December.", PAYMENT).grounded).toBe(true);
    expect(check("AKN-1001 was paid at 10:06 on 15 December.", PAYMENT).unsupported).toEqual(["10:06"]);
  });

  it.each([
    ["an invented amount", "You made GHS 340.00 this week.", ["GHS 340.00"]],
    ["an amount that is off by a pesewa", "You made GHS 330.01 this week.", ["GHS 330.01"]],
    ["a rounded amount", "You made about GHS 300 this week.", ["GHS 300"]],
    ["an invented amount in words", "You made four hundred cedis.", ["400 cedis"]],
    ["the wrong sign", "You made -GHS 330.00 this week.", ["-GHS 330.00"]],
    ["a percentage", "GHS 330.00, up 12% on last week.", ["12%"]],
    ["another currency", "GHS 330.00 is about $30.", ["$30"]],
    ["a date no tool gave", "You made GHS 330.00 since 1 December.", ["1 December"]],
    ["a year no tool gave", "Better than 2025: GHS 330.00.", ["2025"]],
    ["an invented count", "You made GHS 330.00 from 12 sales.", ["12"]],
    ["a whole amount passed off as a count", "You made 330 sales.", ["330"]],
  ])("catches %s", (_label, answer, unsupported) => {
    expect(check(answer, REVENUE)).toEqual({ grounded: false, unsupported });
  });

  it("does not let a count vouch for money", () => {
    expect(check("You are owed GHS 3.00.", INVOICES).unsupported).toEqual(["GHS 3.00"]);
  });

  it("does not do sums, even right ones", () => {
    expect(check("Shop 24 and Kofi owe GHS 700.00 together.", INVOICES).unsupported).toEqual(["GHS 700.00"]);
  });

  it("does not let digits in a name or reference vouch for figures", () => {
    expect(check("You have 24 unpaid invoices.", INVOICES).unsupported).toEqual(["24"]);
    expect(check("INV-0003 and INV-00011 are unpaid.", INVOICES).unsupported).toEqual(["INV-0003", "INV-00011"]);
  });

  it("trusts no figure when no tool ran", () => {
    expect(check("You made GHS 330.00 this week.")).toEqual({ grounded: false, unsupported: ["GHS 330.00"] });
    expect(check("Today is 18 December 2026.").grounded).toBe(true);
  });

  it("lists each unsupported figure once, in order", () => {
    expect(check("GHS 5.00, no, GHS 6.00. Yes, GHS 5.00.", REVENUE).unsupported).toEqual(["GHS 5.00", "GHS 6.00"]);
  });

  it("copes with names full of regular expression characters", () => {
    const customer = ok({ customer: "A+ (24) [Shop]*", due: money(100) });
    expect(check("A+ (24) [Shop]* owes GHS 1.00.", customer).grounded).toBe(true);
  });
});
