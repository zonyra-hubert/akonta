import { describe, expect, it } from "vitest";
import { BUSINESS_A, BUSINESS_B, FIXTURE, FIXTURE_NOW } from "../testing/fixture.js";
import { InMemoryAgentDataSource } from "../testing/in-memory-data-source.js";
import type { ToolContext } from "../tool.js";
import { getRevenue } from "./get-revenue.js";

function context(businessId = BUSINESS_A): ToolContext & { data: InMemoryAgentDataSource } {
  return { businessId, now: FIXTURE_NOW, data: new InMemoryAgentDataSource(FIXTURE) };
}

async function run(args: unknown, ctx = context()) {
  return getRevenue.output.parse(await getRevenue.run(getRevenue.input.parse(args), ctx));
}

describe("get_revenue", () => {
  it("reports today's net revenue, up to now", async () => {
    expect(await run({ period: "today" })).toEqual({
      period: "today",
      first_day: "2026-12-18",
      last_day: "2026-12-18",
      as_of: "2026-12-18T14:30:00.000Z",
      revenue: { pesewas: 3_000, formatted: "GHS 30.00" },
    });
  });

  it("reports a named period", async () => {
    expect(await run({ period: "this_month" })).toMatchObject({
      first_day: "2026-12-01",
      last_day: "2026-12-18",
      revenue: { pesewas: 33_000, formatted: "GHS 330.00" },
    });
    expect(await run({ period: "last_month" })).toMatchObject({
      first_day: "2026-11-01",
      last_day: "2026-11-30",
      revenue: { pesewas: 10_000 },
    });
  });

  it("reports custom dates, including the last day in full", async () => {
    expect(await run({ period: "custom", from: "2026-12-15", to: "2026-12-17" })).toMatchObject({
      first_day: "2026-12-15",
      last_day: "2026-12-17",
      revenue: { pesewas: 30_000 },
    });
  });

  it("reports zero, not nothing, for a quiet period", async () => {
    expect((await run({ period: "custom", from: "2026-10-01", to: "2026-10-31" })).revenue).toEqual({
      pesewas: 0,
      formatted: "GHS 0.00",
    });
  });

  it("reports the business in the context, never another", async () => {
    const ctx = context(BUSINESS_B);
    expect((await run({ period: "today" }, ctx)).revenue.pesewas).toBe(77_700);
    expect(ctx.data.calls).toEqual([{ method: "revenue", businessId: BUSINESS_B }]);
  });

  it("refuses a business id smuggled into the arguments", () => {
    expect(getRevenue.input.safeParse({ period: "today", businessId: BUSINESS_B }).success).toBe(false);
  });

  it.each([
    [{}],
    [{ period: "last_quarter" }],
    [{ period: "custom" }],
    [{ period: "today", from: "2026-12-01" }],
    [{ period: "custom", from: "2026-12-10", to: "2026-12-01" }],
  ])("refuses %j", (args) => {
    expect(getRevenue.input.safeParse(args).success).toBe(false);
  });
});
