import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ToolCallCard } from "./tool-call-card";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("ToolCallCard", () => {
  it("shows a running call as busy, with no result yet", () => {
    const html = renderToStaticMarkup(
      <ToolCallCard call={{ toolName: "get_revenue", state: "input-available", input: { period: "today" } }} />,
    );
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('data-status="running"');
    expect(text(html)).toContain("In progress: Checking your revenue today…");
  });

  it("shows the headline once done", () => {
    const html = renderToStaticMarkup(
      <ToolCallCard
        call={{
          toolName: "list_unpaid_invoices",
          state: "output-available",
          input: {},
          output: { total_count: 2, total_due: { pesewas: 50_000, formatted: "GHS 500.00" } },
        }}
      />,
    );
    expect(html).not.toContain("aria-busy");
    expect(text(html)).toContain("Done: Looked up unpaid invoices 2 invoices · GHS 500.00 still owed");
  });

  it("explains a failure without the model's instructions", () => {
    const html = renderToStaticMarkup(
      <ToolCallCard call={{ toolName: "find_payment", state: "output-error", input: {}, errorText: "TOOL_TIMEOUT" }} />,
    );
    expect(html).toContain('data-status="failed"');
    expect(text(html)).toContain("Could not check: Searched your payments Your books took too long to answer.");
    expect(html).not.toContain("TOOL_TIMEOUT");
  });

  it("escapes what the model typed into a search", () => {
    const html = renderToStaticMarkup(
      <ToolCallCard call={{ toolName: "find_payment", state: "input-available", input: { payer: "<img src=x>" } }} />,
    );
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x&gt;");
  });
});
