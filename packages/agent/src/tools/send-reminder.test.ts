import { describe, expect, it } from "vitest";
import { ActionNotPossibleError } from "../errors.js";
import { BUSINESS_A, BUSINESS_B, FIXTURE, FIXTURE_NOW } from "../testing/fixture.js";
import { InMemoryAgentDataSource } from "../testing/in-memory-data-source.js";
import { InMemoryActionProposals } from "../testing/in-memory-proposals.js";
import type { ToolContext } from "../tool.js";
import { AWAITING_APPROVAL_NOTE } from "./proposals.js";
import { sendReminder } from "./send-reminder.js";

function setup(businessId = BUSINESS_A) {
  const proposals = new InMemoryActionProposals();
  const data = new InMemoryAgentDataSource(FIXTURE);
  const context: ToolContext = { businessId, now: FIXTURE_NOW, data, proposals };
  const run = async (args: unknown, ctx: ToolContext = context) =>
    sendReminder.output.parse(await sendReminder.run(sendReminder.input.parse(args), ctx));
  return { proposals, data, context, run };
}

describe("send_reminder", () => {
  it("proposes a reminder for what is still owed and sends nothing itself", async () => {
    const { run, proposals } = setup();
    expect(await run({ invoice_number: "INV-0002" })).toEqual({
      status: "awaiting_approval",
      action_id: "act_1",
      summary: "Email Kofi Boateng (kofi@example.com) a reminder to pay GHS 200.00 on INV-0002, due 25 Dec 2026",
      expires_at: "2026-12-18T14:45:00.000Z",
      note: AWAITING_APPROVAL_NOTE,
      action: "send_reminder",
      reminder: {
        invoice_number: "INV-0002",
        customer: "Kofi Boateng",
        customer_email: "kofi@example.com",
        due: { pesewas: 20_000, formatted: "GHS 200.00" },
        due_date: "2026-12-25",
      },
    });
    expect(proposals.proposed).toEqual([
      expect.objectContaining({ kind: "send_reminder", businessId: BUSINESS_A, params: { invoiceId: `${BUSINESS_A}:INV-0002` } }),
    ]);
  });

  it("accepts the number in any case and with stray spaces", async () => {
    const { run } = setup();
    expect((await run({ invoice_number: " inv-0001 " })).reminder.invoice_number).toBe("INV-0001");
  });

  it("leaves the due date out of the summary when there is none", async () => {
    const data = new InMemoryAgentDataSource({
      ...FIXTURE,
      customers: FIXTURE.customers.map((c) => (c.key === "esi" ? { ...c, email: "esi@example.com" } : c)),
    });
    const { run, context } = setup();
    const result = await run({ invoice_number: "INV-0003" }, { ...context, data });
    expect(result.summary).toBe("Email Esi Owusu (esi@example.com) a reminder to pay GHS 120.00 on INV-0003");
    expect(result.reminder.due_date).toBeNull();
  });

  it.each([
    ["INV-0004", /already paid in full/],
    ["INV-0007", /already paid in full/],
    ["INV-0006", /was cancelled/],
    ["INV-0005", /draft that was never sent/],
    ["INV-0003", /Esi Owusu has no email address on file/],
    ["INV-9999", /There is no invoice INV-9999/],
  ])("refuses %s and proposes nothing", async (number, message) => {
    const { run, proposals } = setup();
    const attempt = run({ invoice_number: number });
    await expect(attempt).rejects.toThrow(ActionNotPossibleError);
    await expect(attempt).rejects.toThrow(message);
    expect(proposals.proposed).toEqual([]);
  });

  it("only looks among the business's own invoices", async () => {
    const { run, data } = setup(BUSINESS_B);
    await expect(run({ invoice_number: "INV-0002" })).rejects.toThrow(/There is no invoice/);
    expect(data.calls).toEqual([{ method: "findInvoice", businessId: BUSINESS_B }]);
  });

  it("refuses without somewhere to put proposals", async () => {
    const { run, context } = setup();
    const { proposals: _unused, ...withoutProposals } = context;
    await expect(run({ invoice_number: "INV-0002" }, withoutProposals)).rejects.toThrow(/cannot be made from here/);
  });

  it.each([
    ["no invoice number", {}],
    ["something that is not an invoice number", { invoice_number: "Kofi" }],
    ["an id instead of a number", { invoice_number: "cmabc123" }],
    ["extra fields", { invoice_number: "INV-0002", message: "Pay up" }],
  ])("refuses input with %s", (_case, args) => {
    expect(sendReminder.input.safeParse(args).success).toBe(false);
  });
});
