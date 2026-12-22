import { describe, expect, it } from "vitest";
import { ActionNotPossibleError } from "../errors.js";
import { BUSINESS_A, BUSINESS_B, FIXTURE, FIXTURE_NOW } from "../testing/fixture.js";
import { InMemoryAgentDataSource } from "../testing/in-memory-data-source.js";
import { InMemoryActionProposals } from "../testing/in-memory-proposals.js";
import type { ToolContext } from "../tool.js";
import { createInvoice } from "./create-invoice.js";
import { AWAITING_APPROVAL_NOTE } from "./proposals.js";

function setup(businessId = BUSINESS_A) {
  const proposals = new InMemoryActionProposals();
  const data = new InMemoryAgentDataSource(FIXTURE);
  const context: ToolContext = { businessId, now: FIXTURE_NOW, data, proposals };
  const run = async (args: unknown, ctx: ToolContext = context) =>
    createInvoice.output.parse(await createInvoice.run(createInvoice.input.parse(args), ctx));
  return { proposals, data, context, run };
}

describe("create_invoice", () => {
  it("proposes an invoice for the owner to approve and changes nothing else", async () => {
    const { run, proposals } = setup();
    const result = await run({ customer: "Kofi", amount_ghs: 250, description: "Kente cloth", due_in_days: 7 });

    expect(result).toEqual({
      status: "awaiting_approval",
      action_id: "act_1",
      summary: "Invoice Kofi Boateng GHS 250.00 for Kente cloth, due 25 Dec 2026",
      expires_at: "2026-12-18T14:45:00.000Z",
      note: AWAITING_APPROVAL_NOTE,
      action: "create_invoice",
      invoice: {
        customer: "Kofi Boateng",
        customer_email: "kofi@example.com",
        amount: { pesewas: 25_000, formatted: "GHS 250.00" },
        description: "Kente cloth",
        due_date: "2026-12-25",
      },
    });
    expect(proposals.proposed).toEqual([
      {
        id: "act_1",
        businessId: BUSINESS_A,
        expiresAt: new Date("2026-12-18T14:45:00.000Z"),
        kind: "create_invoice",
        params: { customerId: "kofi", amountPesewas: 25_000, description: "Kente cloth", dueDate: "2026-12-25" },
        summary: "Invoice Kofi Boateng GHS 250.00 for Kente cloth, due 25 Dec 2026",
      },
    ]);
  });

  it("stores ids and pesewas, never the name the model wrote", async () => {
    const { run, proposals } = setup();
    await run({ customer: "esi", amount_ghs: 19.99 });
    expect(proposals.proposed[0]?.params).toEqual({ customerId: "esi", amountPesewas: 1_999, description: null, dueDate: null });
    expect(proposals.proposed[0]?.summary).toBe("Invoice Esi Owusu GHS 19.99");
  });

  it("takes an exact due date, including today", async () => {
    const { run } = setup();
    expect((await run({ customer: "Ama", amount_ghs: 10, due_date: "2027-01-15" })).invoice.due_date).toBe("2027-01-15");
    expect((await run({ customer: "Ama", amount_ghs: 10, due_in_days: 0 })).invoice.due_date).toBe("2026-12-18");
  });

  it("finds the customer by email", async () => {
    const { run } = setup();
    expect((await run({ customer: "ama@example.com", amount_ghs: 10 })).invoice.customer).toBe("Ama Mensah");
  });

  it("picks the customer whose whole name it is when part of it fits others", async () => {
    const data = new InMemoryAgentDataSource({
      ...FIXTURE,
      customers: [...FIXTURE.customers, { key: "ama-2", businessId: BUSINESS_A, name: "Ama Mensah Jnr", email: null }],
    });
    const { run, context } = setup();
    const result = await run({ customer: "ama mensah", amount_ghs: 10 }, { ...context, data });
    expect(result.invoice.customer).toBe("Ama Mensah");
  });

  it("asks which customer is meant when a name fits several", async () => {
    const { run, proposals } = setup();
    await expect(run({ customer: "example.com", amount_ghs: 10 })).rejects.toThrow(
      new ActionNotPossibleError(
        "create_invoice",
        '"example.com" fits more than one customer: Ama Mensah (ama@example.com), Kofi Boateng (kofi@example.com). Ask the owner which one they mean.',
      ),
    );
    expect(proposals.proposed).toEqual([]);
  });

  it("says how many more match beyond the ones it names", async () => {
    const extra = Array.from({ length: 6 }, (_, i) => ({ key: `k${i}`, businessId: BUSINESS_A, name: `Kwame ${i}`, email: null }));
    const { run, context } = setup();
    const data = new InMemoryAgentDataSource({ ...FIXTURE, customers: [...FIXTURE.customers, ...extra] });
    await expect(run({ customer: "kwame", amount_ghs: 10 }, { ...context, data })).rejects.toThrow(/Kwame 4, and 1 more\. Ask/);
  });

  it("refuses a customer who does not exist", async () => {
    const { run, proposals } = setup();
    await expect(run({ customer: "Yaw", amount_ghs: 10 })).rejects.toThrow(/No customer matches "Yaw"/);
    expect(proposals.proposed).toEqual([]);
  });

  it("only looks among the business's own customers", async () => {
    const { run, data } = setup(BUSINESS_B);
    await expect(run({ customer: "Kofi", amount_ghs: 10 })).rejects.toThrow(ActionNotPossibleError);
    expect(data.calls).toEqual([{ method: "findCustomers", businessId: BUSINESS_B }]);
  });

  it.each([
    ["a due date that has passed", { due_date: "2026-12-17" }, /already passed/],
    ["a due date over a year away", { due_date: "2027-12-19" }, /more than a year away/],
  ])("refuses %s", async (_case, change, message) => {
    const { run } = setup();
    await expect(run({ customer: "Kofi", amount_ghs: 10, ...change })).rejects.toThrow(message);
  });

  it("refuses without somewhere to put proposals", async () => {
    const { run, context } = setup();
    const { proposals: _unused, ...withoutProposals } = context;
    await expect(run({ customer: "Kofi", amount_ghs: 10 }, withoutProposals)).rejects.toThrow(/cannot be made from here/);
  });

  describe("input", () => {
    const valid = { customer: "Kofi", amount_ghs: 10 };

    it.each([
      ["no customer", { amount_ghs: 10 }],
      ["a blank customer", { ...valid, customer: "  " }],
      ["no amount", { customer: "Kofi" }],
      ["an amount under GHS 0.10", { ...valid, amount_ghs: 0.09 }],
      ["a fraction of a pesewa", { ...valid, amount_ghs: 1.005 }],
      ["a negative amount", { ...valid, amount_ghs: -5 }],
      ["both due fields", { ...valid, due_in_days: 3, due_date: "2026-12-30" }],
      ["a due date that is not a real day", { ...valid, due_date: "2026-02-30" }],
      ["a due date over a year away in days", { ...valid, due_in_days: 366 }],
      ["a long description", { ...valid, description: "x".repeat(201) }],
      ["a business id", { ...valid, business_id: BUSINESS_B }],
    ])("refuses %s", (_case, args) => {
      expect(createInvoice.input.safeParse(args).success).toBe(false);
    });
  });
});
