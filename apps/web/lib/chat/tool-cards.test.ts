import { describe, expect, it } from "vitest";
import { describeToolCall, pendingProposal } from "./tool-cards";

const money = (formatted: string) => ({ pesewas: 0, formatted });

describe("describeToolCall", () => {
  describe("get_revenue", () => {
    const input = { period: "this_week" };
    const output = { period: "this_week", first_day: "2026-12-14", last_day: "2026-12-20", as_of: "x", revenue: money("GHS 330.00") };

    it("says what it is checking while it runs", () => {
      expect(describeToolCall({ toolName: "get_revenue", state: "input-available", input })).toEqual({
        status: "running",
        title: "Checking your revenue this week…",
        detail: null,
      });
    });

    it("shows the figure and the days it covers once done", () => {
      expect(describeToolCall({ toolName: "get_revenue", state: "output-available", input, output })).toEqual({
        status: "done",
        title: "Checked your revenue this week",
        detail: "GHS 330.00 · 14 Dec 2026 to 20 Dec 2026",
      });
    });

    it("shows a single day once", () => {
      const today = { ...output, first_day: "2026-12-20", last_day: "2026-12-20" };
      const view = describeToolCall({ toolName: "get_revenue", state: "output-available", input: { period: "today" }, output: today });
      expect(view.detail).toBe("GHS 330.00 · 20 Dec 2026");
    });

    it.each([
      [{ period: "custom", from: "2026-12-01", to: "2026-12-05" }, "Checked your revenue from 1 Dec 2026 to 5 Dec 2026"],
      [{ period: "custom", from: "2026-12-01", to: "2026-12-01" }, "Checked your revenue on 1 Dec 2026"],
      [{ period: "custom", from: "2026-12-01" }, "Checked your revenue since 1 Dec 2026"],
      [{ period: "last_30_days" }, "Checked your revenue over the last 30 days"],
      [{ period: "fortnight" }, "Checked your revenue"],
      ["not an object", "Checked your revenue"],
    ])("words the period %o", (periodInput, title) => {
      expect(describeToolCall({ toolName: "get_revenue", state: "output-available", input: periodInput, output }).title).toBe(title);
    });
  });

  describe("list_unpaid_invoices", () => {
    it("says how many invoices and how much is owed", () => {
      const view = describeToolCall({
        toolName: "list_unpaid_invoices",
        state: "output-available",
        input: {},
        output: { today: "2026-12-20", invoices: [], total_count: 3, total_due: money("GHS 1,200.00") },
      });
      expect(view).toEqual({ status: "done", title: "Looked up unpaid invoices", detail: "3 invoices · GHS 1,200.00 still owed" });
    });

    it("says when nothing is owed, and singular counts read naturally", () => {
      const describe = (total_count: number) =>
        describeToolCall({
          toolName: "list_unpaid_invoices",
          state: "output-available",
          input: {},
          output: { total_count, total_due: money("GHS 50.00") },
        }).detail;
      expect(describe(0)).toBe("Nothing is owed");
      expect(describe(1)).toBe("1 invoice · GHS 50.00 still owed");
    });

    it("mentions the customer and overdue filter", () => {
      const view = describeToolCall({
        toolName: "list_unpaid_invoices",
        state: "input-available",
        input: { customer: "Kofi", overdue_only: true },
      });
      expect(view.title).toBe("Looking up overdue invoices for “Kofi”…");
    });
  });

  describe("find_payment", () => {
    it.each([
      [{ reference: "AKN-1A2B3C" }, "Searched for payment AKN-1A2B3C"],
      [{ payer: "ama@example.com", period: "yesterday" }, "Searched your payments from “ama@example.com” yesterday"],
      [{}, "Searched your payments"],
      [{ reference: 42 }, "Searched your payments"],
    ])("words the search %o", (input, title) => {
      const view = describeToolCall({ toolName: "find_payment", state: "output-available", input, output: { payments: [], total_count: 0 } });
      expect(view.title).toBe(title);
    });

    it("says how many payments it found", () => {
      const found = (total_count: number) =>
        describeToolCall({ toolName: "find_payment", state: "output-available", input: {}, output: { payments: [], total_count } }).detail;
      expect(found(0)).toBe("No matching payments");
      expect(found(1)).toBe("Found 1 payment");
      expect(found(7)).toBe("Found 7 payments");
    });
  });

  describe("failures and surprises", () => {
    it.each([
      ["TOOL_TIMEOUT", "Your books took too long to answer."],
      ["INVALID_INPUT", "The assistant asked in a way your books did not understand."],
      ["SOMETHING_NEW", "This could not be checked."],
      [undefined, "This could not be checked."],
    ])("explains a %s failure in plain words", (errorText, detail) => {
      const view = describeToolCall({ toolName: "get_revenue", state: "output-error", input: { period: "today" }, errorText });
      expect(view).toEqual({ status: "failed", title: "Checked your revenue today", detail });
    });

    it("gives an unknown tool a generic card", () => {
      expect(describeToolCall({ toolName: "mystery", state: "input-available", input: {} })).toEqual({
        status: "running",
        title: "Checking your books…",
        detail: null,
      });
      expect(describeToolCall({ toolName: "mystery", state: "output-available", output: { a: 1 } })).toEqual({
        status: "done",
        title: "Checked your books",
        detail: null,
      });
    });

    it("shows no headline for an output it does not recognise, never raw JSON", () => {
      const view = describeToolCall({ toolName: "get_revenue", state: "output-available", input: {}, output: { surprise: true } });
      expect(view.detail).toBeNull();
    });
  });

  describe("write tools", () => {
    const proposal = {
      status: "awaiting_approval",
      action_id: "act_1",
      summary: "Invoice Kofi Boateng GHS 250.00, due 25 Dec 2026",
      expires_at: "2026-12-22T10:15:00.000Z",
      note: "Nothing has changed yet.",
      action: "create_invoice",
      invoice: {},
    };

    it("says what is being prepared, and for whom", () => {
      expect(describeToolCall({ toolName: "create_invoice", state: "input-available", input: { customer: "Kofi" } }).title).toBe(
        "Preparing an invoice for “Kofi”…",
      );
      expect(
        describeToolCall({ toolName: "send_reminder", state: "input-available", input: { invoice_number: "INV-0002" } }).title,
      ).toBe("Preparing a reminder about INV-0002…");
    });

    it("shows the proposal's summary once prepared", () => {
      expect(
        describeToolCall({ toolName: "create_invoice", state: "output-available", input: { customer: "Kofi" }, output: proposal }),
      ).toEqual({ status: "done", title: "Prepared an invoice for “Kofi”", detail: proposal.summary });
    });

    it("explains a refusal without the model's instructions", () => {
      expect(
        describeToolCall({ toolName: "send_reminder", state: "output-error", input: {}, errorText: "ACTION_NOT_POSSIBLE" }).detail,
      ).toBe("This could not be prepared. Akonta explains why below.");
    });
  });

  describe("pendingProposal", () => {
    const output = { status: "awaiting_approval", action_id: "act_7", summary: "Remind Kofi", expires_at: "2026-12-22T10:15:00.000Z" };

    it("finds the change a finished write tool is waiting on", () => {
      expect(pendingProposal({ toolName: "send_reminder", state: "output-available", output })).toEqual({
        actionId: "act_7",
        summary: "Remind Kofi",
        expiresAt: new Date("2026-12-22T10:15:00.000Z"),
      });
    });

    it.each([
      ["a read tool, even with the same output", { toolName: "get_revenue", state: "output-available", output }],
      ["a call still running", { toolName: "send_reminder", state: "input-available" }],
      ["a failed call", { toolName: "send_reminder", state: "output-error", errorText: "ACTION_NOT_POSSIBLE" }],
      ["an output without an action id", { toolName: "send_reminder", state: "output-available", output: { ...output, action_id: "" } }],
      ["an output that is not awaiting approval", { toolName: "create_invoice", state: "output-available", output: { ...output, status: "done" } }],
    ])("ignores %s", (_case, call) => {
      expect(pendingProposal(call)).toBeNull();
    });
  });
});
