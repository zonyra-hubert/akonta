import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { RevenueChange } from "@/lib/dashboard/revenue-change";
import { RevenueCards } from "./revenue-cards";

function render(change: RevenueChange, revenuePesewas = 125_050): string {
  return renderToStaticMarkup(<RevenueCards figures={[{ period: "today", revenuePesewas, change }]} />);
}

describe("RevenueCards", () => {
  it("shows each period's revenue in cedis, in the order given", () => {
    const change = { kind: "same" } as const;
    const html = renderToStaticMarkup(
      <RevenueCards
        figures={[
          { period: "today", revenuePesewas: 0, change },
          { period: "week", revenuePesewas: 125_050, change },
          { period: "month", revenuePesewas: 12_345_678, change },
        ]}
      />,
    );
    const text = html.replace(/<[^>]+>/g, "|");
    expect(text).toMatch(/Today\|.*GHS 0\.00.*This week\|.*GHS 1,250\.50.*This month\|.*GHS 123,456\.78/);
  });

  it.each<[RevenueChange, string]>([
    [{ kind: "up", percent: 25 }, "25% more than this time yesterday"],
    [{ kind: "down", percent: 12 }, "12% less than this time yesterday"],
    [{ kind: "up", percent: 0 }, "Under 1% more than this time yesterday"],
    [{ kind: "same" }, "Same as this time yesterday"],
    [{ kind: "no-baseline" }, "No revenue by this time yesterday"],
  ])("puts %o into words", (change, words) => {
    expect(render(change)).toContain(words);
  });

  it("shows a day with more refunds than sales as negative", () => {
    expect(render({ kind: "no-baseline" }, -2_500)).toContain("-GHS 25.00");
  });
});
