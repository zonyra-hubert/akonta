import { describe, expect, it } from "vitest";
import { BUSINESS_A, BUSINESS_B, FIXTURE, FIXTURE_NOW } from "../testing/fixture.js";
import { InMemoryAgentDataSource } from "../testing/in-memory-data-source.js";
import type { ToolContext } from "../tool.js";
import { listUnpaidInvoices } from "./list-unpaid-invoices.js";

function context(businessId = BUSINESS_A, now = FIXTURE_NOW): ToolContext {
  return { businessId, now, data: new InMemoryAgentDataSource(FIXTURE) };
}

async function run(args: unknown, ctx = context()) {
  return listUnpaidInvoices.output.parse(await listUnpaidInvoices.run(listUnpaidInvoices.input.parse(args), ctx));
}

describe("list_unpaid_invoices", () => {
  it("lists what is still owed, with totals", async () => {
    const result = await run({});
    expect(result.today).toBe("2026-12-18");
    expect(result.invoices.map((invoice) => invoice.number)).toEqual(["INV-0001", "INV-0002", "INV-0003"]);
    expect(result.total_count).toBe(3);
    expect(result.total_due).toEqual({ pesewas: 82_000, formatted: "GHS 820.00" });
  });

  it("describes an overdue invoice", async () => {
    const [first] = (await run({})).invoices;
    expect(first).toEqual({
      number: "INV-0001",
      customer: "Ama Mensah",
      customer_email: "ama@example.com",
      description: "Catering, office party",
      status: "overdue",
      amount: { pesewas: 50_000, formatted: "GHS 500.00" },
      paid: { pesewas: 0, formatted: "GHS 0.00" },
      due: { pesewas: 50_000, formatted: "GHS 500.00" },
      issued_on: "2026-12-01",
      due_date: "2026-12-10",
      days_overdue: 8,
    });
  });

  it("shows part payments and what is left", async () => {
    const second = (await run({})).invoices[1];
    expect(second).toMatchObject({
      status: "open",
      paid: { pesewas: 10_000 },
      due: { pesewas: 20_000, formatted: "GHS 200.00" },
      days_overdue: null,
    });
  });

  it("never calls an invoice without a due date overdue", async () => {
    expect((await run({})).invoices[2]).toMatchObject({ due_date: null, status: "open", days_overdue: null });
  });

  it("keeps an invoice on its due date open, and overdue from the next day", async () => {
    const onDueDate = context(BUSINESS_A, new Date("2026-12-10T23:59:00.000Z"));
    expect((await run({}, onDueDate)).invoices[0]).toMatchObject({ status: "open", days_overdue: null });
    const nextDay = context(BUSINESS_A, new Date("2026-12-11T00:00:00.000Z"));
    expect((await run({}, nextDay)).invoices[0]).toMatchObject({ status: "overdue", days_overdue: 1 });
  });

  it("lists only overdue invoices when asked", async () => {
    const result = await run({ overdue_only: true });
    expect(result.invoices.map((invoice) => invoice.number)).toEqual(["INV-0001"]);
    expect(result.total_due.pesewas).toBe(50_000);
  });

  it("narrows to one customer, trimming what the model typed", async () => {
    const result = await run({ customer: "  kofi " });
    expect(result.invoices.map((invoice) => invoice.customer)).toEqual(["Kofi Boateng"]);
  });

  it("totals every match beyond the limit", async () => {
    const result = await run({ limit: 1 });
    expect(result.invoices).toHaveLength(1);
    expect(result).toMatchObject({ total_count: 3, total_due: { pesewas: 82_000 } });
  });

  it("reports an empty list and zero owed when nothing matches", async () => {
    expect(await run({ customer: "nobody" })).toEqual({
      today: "2026-12-18",
      invoices: [],
      total_count: 0,
      total_due: { pesewas: 0, formatted: "GHS 0.00" },
    });
  });

  it("lists only the context's business", async () => {
    const result = await run({}, context(BUSINESS_B));
    expect(result.total_due.pesewas).toBe(99_900);
  });

  it.each([
    [{ limit: 0 }],
    [{ limit: 26 }],
    [{ limit: 2.5 }],
    [{ customer: "   " }],
    [{ customer: "x".repeat(101) }],
    [{ overdue_only: "yes" }],
    [{ status: "paid" }],
  ])("refuses %j", (args) => {
    expect(listUnpaidInvoices.input.safeParse(args).success).toBe(false);
  });
});
