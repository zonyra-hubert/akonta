import { ZodError } from "zod";
import { describe, expect, it } from "vitest";
import { MAX_ACTION_SUMMARY, parseActionProposal } from "./actions.js";

const invoice = {
  kind: "create_invoice",
  params: { customerId: "cus_1", amountPesewas: 50_000, description: "Catering", dueDate: "2026-12-31" },
  summary: "Invoice Ama Mensah for GHS 500.00, due 31 Dec 2026",
} as const;

describe("parseActionProposal", () => {
  it("accepts a well-formed invoice proposal", () => {
    expect(parseActionProposal(invoice)).toEqual(invoice);
  });

  it("accepts a reminder proposal", () => {
    const reminder = { kind: "send_reminder", params: { invoiceId: "inv_1" }, summary: "Remind Kofi about INV-0002" };
    expect(parseActionProposal(reminder)).toEqual(reminder);
  });

  it("allows an invoice with no description or due date", () => {
    const bare = { ...invoice, params: { ...invoice.params, description: null, dueDate: null } };
    expect(parseActionProposal(bare).params).toMatchObject({ description: null, dueDate: null });
  });

  it("tidies the summary's whitespace", () => {
    expect(parseActionProposal({ ...invoice, summary: "  Invoice\n Ama   " }).summary).toBe("Invoice Ama");
  });

  it.each([
    ["a fraction of a pesewa", { amountPesewas: 100.5 }],
    ["less than GHS 0.10", { amountPesewas: 9 }],
    ["a negative amount", { amountPesewas: -100 }],
    ["more than a Postgres integer holds", { amountPesewas: 2_147_483_648 }],
    ["a date that does not exist", { dueDate: "2026-02-30" }],
    ["a timestamp for a due date", { dueDate: "2026-12-31T00:00:00Z" }],
    ["a blank description", { description: "  " }],
    ["a description over 200 characters", { description: "x".repeat(201) }],
    ["an empty customer id", { customerId: "" }],
  ])("refuses an invoice with %s", (_case, change) => {
    expect(() => parseActionProposal({ ...invoice, params: { ...invoice.params, ...change } })).toThrow(ZodError);
  });

  it("refuses params that belong to another kind", () => {
    expect(() => parseActionProposal({ ...invoice, kind: "send_reminder" })).toThrow(ZodError);
  });

  it("refuses extra params, such as a business id", () => {
    expect(() => parseActionProposal({ ...invoice, params: { ...invoice.params, businessId: "biz_2" } })).toThrow(ZodError);
  });

  it("refuses an unknown kind", () => {
    expect(() => parseActionProposal({ ...invoice, kind: "delete_invoice" })).toThrow(ZodError);
  });

  it.each([
    ["blank", "   "],
    ["too long", "x".repeat(MAX_ACTION_SUMMARY + 1)],
  ])("refuses a summary that is %s", (_case, summary) => {
    expect(() => parseActionProposal({ ...invoice, summary })).toThrow(ZodError);
  });
});
