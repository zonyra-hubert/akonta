import { describe, expect, it } from "vitest";
import type { ToolResult } from "../toolbox.js";
import { collectEvidence } from "./evidence.js";

const NOW = new Date("2026-12-18T14:30:00.000Z");
const ok = (output: unknown): { result: ToolResult } => ({ result: { ok: true, tool: "test_tool", output } });
const collect = (...outputs: unknown[]) => collectEvidence({ toolCalls: outputs.map(ok), now: NOW });

describe("collectEvidence", () => {
  it("knows only today's date before any tool has run", () => {
    expect(collect()).toEqual({
      amounts: new Set(),
      numbers: new Set(),
      days: new Set(["2026-12-18"]),
      minutesOfDay: new Set(),
      quotes: [],
      asked: [],
      checkedBooks: false,
    });
  });

  it("keeps the question's figures apart from what the books say", () => {
    const evidence = collectEvidence({ toolCalls: [], now: NOW, question: "Did Kofi pay GHS 500?" });
    expect(evidence.asked).toMatchObject([{ kind: "money", pesewas: 50_000 }]);
    expect(evidence.amounts).toEqual(new Set());
  });

  it("collects amounts, counts, dates and times by kind, however deep", () => {
    const evidence = collect({
      total_count: 7,
      invoices: [{ due: { pesewas: 50_000, formatted: "GHS 500.00" }, due_date: "2026-12-10", days_overdue: 8 }],
      paid_at: "2026-12-15T10:05:00.000Z",
      nothing: null,
    });
    expect(evidence.amounts).toEqual(new Set([50_000]));
    // The 1 is the length of the list.
    expect(evidence.numbers).toEqual(new Set([7, 1, 8]));
    expect(evidence.days).toEqual(new Set(["2026-12-18", "2026-12-10", "2026-12-15"]));
    expect(evidence.minutesOfDay).toEqual(new Set([605]));
    expect(evidence.checkedBooks).toBe(true);
  });

  it("never counts an amount's raw pesewas as a plain number", () => {
    expect(collect({ due: { pesewas: 50_000, formatted: "GHS 500.00" } }).numbers).toEqual(new Set());
  });

  it("takes nothing from a failed call", () => {
    const failed: ToolResult = { ok: false, tool: "get_revenue", error: { code: "INVALID_INPUT", message: "at most 20" } };
    const evidence = collectEvidence({ toolCalls: [{ result: failed }], now: NOW });
    expect(evidence).toMatchObject({ checkedBooks: false, numbers: new Set(), quotes: [] });
  });

  it("combines every successful call in the run", () => {
    const amount = (pesewas: number, formatted: string) => ({ revenue: { pesewas, formatted } });
    expect(collect(amount(100, "GHS 1.00"), amount(200, "GHS 2.00")).amounts).toEqual(new Set([100, 200]));
  });

  it("keeps text with digits as quotes, longest first, without reading figures out of it", () => {
    const evidence = collect({ number: "INV-0001", customer: "Kofi 24 Hour Shop", description: "Catering for 50 people", status: "open" });
    expect(evidence.quotes).toEqual(["Catering for 50 people", "Kofi 24 Hour Shop", "INV-0001"]);
    expect(evidence.numbers).toEqual(new Set());
  });

  it.each(["GHS 9,999", "9999", "9,999 cedis", "100%", "$500", "12/12/2026"])(
    "will not quote %j, which is a bare figure someone typed",
    (description) => {
      expect(collect({ description }).quotes).toEqual([]);
    },
  );

  it("lets rolling periods be named in words", () => {
    expect(collect({ period: "last_30_days" }).quotes).toEqual(expect.arrayContaining(["last 30 days", "past 30 days"]));
  });

  it("accepts names the server vouches for", () => {
    const evidence = collectEvidence({ toolCalls: [], now: NOW, names: ["Shop 24", "Ama's Kitchen"] });
    expect(evidence.quotes).toEqual(["Shop 24"]);
    expect(evidence.checkedBooks).toBe(false);
  });
});
