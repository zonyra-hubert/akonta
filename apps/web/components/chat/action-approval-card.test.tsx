import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ActionApprovalCard } from "./action-approval-card";
import { DecideActionProvider } from "./action-decisions-context";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

const NOW = new Date("2026-12-22T10:05:00.000Z");
const proposal = {
  actionId: "act_1",
  summary: "Email Kofi Boateng (kofi@example.com) a reminder to pay GHS 200.00 on INV-0002",
  expiresAt: new Date("2026-12-22T10:15:00.000Z"),
};

describe("ActionApprovalCard", () => {
  it("shows the change and asks for a decision, with the deadline in Ghana time", () => {
    const html = renderToStaticMarkup(<ActionApprovalCard proposal={proposal} now={NOW} />);
    expect(html).toContain('aria-label="Waiting for your approval"');
    expect(html).toContain('data-status="awaiting"');
    expect(text(html)).toBe(`Waiting for your approval ${proposal.summary} Approve Decline Approve by 10:15.`);
  });

  it("will not let an expired change be approved, but still lets it be declined", () => {
    const html = renderToStaticMarkup(<ActionApprovalCard proposal={proposal} now={proposal.expiresAt} />);
    expect(text(html)).toContain("This has expired. Ask again if you still want it.");
    const buttons = html.match(/<button[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toMatch(/ disabled=""/);
    expect(buttons[1]).not.toMatch(/ disabled=""/);
  });

  it("decides nothing just by being shown", () => {
    const decide = vi.fn();
    renderToStaticMarkup(
      <DecideActionProvider value={decide}>
        <ActionApprovalCard proposal={proposal} now={NOW} />
      </DecideActionProvider>,
    );
    expect(decide).not.toHaveBeenCalled();
  });

  it("escapes a summary the model influenced", () => {
    const html = renderToStaticMarkup(<ActionApprovalCard proposal={{ ...proposal, summary: "Invoice <b>Kofi</b>" }} now={NOW} />);
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;b&gt;Kofi&lt;/b&gt;");
  });
});
