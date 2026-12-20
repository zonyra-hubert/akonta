import type { UIMessage } from "ai";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChatMessage } from "./chat-message";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("ChatMessage", () => {
  it("shows the owner's question", () => {
    const message: UIMessage = { id: "m1", role: "user", parts: [{ type: "text", text: "Sales today?" }] };
    const html = renderToStaticMarkup(<ChatMessage message={message} />);
    expect(text(html)).toBe("You said: Sales today?");
  });

  it("shows the assistant's tool cards in order, then its answer", () => {
    const message: UIMessage = {
      id: "m2",
      role: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolName: "get_revenue",
          toolCallId: "t1",
          state: "output-available",
          input: { period: "today" },
          output: { first_day: "2026-12-20", last_day: "2026-12-20", revenue: { pesewas: 33_000, formatted: "GHS 330.00" } },
        },
        { type: "dynamic-tool", toolName: "list_unpaid_invoices", toolCallId: "t2", state: "input-available", input: {} },
        { type: "text", text: "You made GHS 330.00 today." },
      ],
    };
    const words = text(renderToStaticMarkup(<ChatMessage message={message} />));
    expect(words).toMatch(
      /^Akonta said: ✓ Done: Checked your revenue today GHS 330\.00 · 20 Dec 2026 … In progress: Looking up unpaid invoices… You made GHS 330\.00 today\.$/,
    );
  });

  it("skips empty text and parts the chat does not use", () => {
    const message: UIMessage = {
      id: "m3",
      role: "assistant",
      parts: [{ type: "step-start" }, { type: "text", text: "  " }, { type: "reasoning", text: "hidden thoughts" }],
    };
    expect(text(renderToStaticMarkup(<ChatMessage message={message} />))).toBe("Akonta said:");
  });

  it("keeps the answer's line breaks", () => {
    const message: UIMessage = { id: "m4", role: "assistant", parts: [{ type: "text", text: "Line one\nLine two" }] };
    const html = renderToStaticMarkup(<ChatMessage message={message} />);
    expect(html).toContain("whitespace-pre-wrap");
    expect(html).toContain("Line one\nLine two");
  });
});
