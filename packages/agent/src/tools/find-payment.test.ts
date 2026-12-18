import { PaymentStatus } from "@akonta/db";
import { describe, expect, it } from "vitest";
import { BUSINESS_A, BUSINESS_B, FIXTURE, FIXTURE_NOW } from "../testing/fixture.js";
import { InMemoryAgentDataSource } from "../testing/in-memory-data-source.js";
import type { ToolContext } from "../tool.js";
import { findPayment } from "./find-payment.js";

function context(businessId = BUSINESS_A): ToolContext {
  return { businessId, now: FIXTURE_NOW, data: new InMemoryAgentDataSource(FIXTURE) };
}

async function run(args: unknown, ctx = context()) {
  return findPayment.output.parse(await findPayment.run(findPayment.input.parse(args), ctx));
}

async function references(args: unknown, ctx = context()) {
  return (await run(args, ctx)).payments.map((payment) => payment.reference);
}

describe("find_payment", () => {
  it("finds a payment by reference and describes it", async () => {
    expect(await run({ reference: "AKN-1002" })).toEqual({
      period: null,
      total_count: 1,
      payments: [
        {
          reference: "AKN-1002",
          status: "success",
          amount: { pesewas: 10_000, formatted: "GHS 100.00" },
          fees: { pesewas: 195, formatted: "GHS 1.95" },
          net: { pesewas: 9_805, formatted: "GHS 98.05" },
          channel: "mobile_money",
          customer: "Kofi Boateng",
          payer_email: "kofi@example.com",
          invoice_number: "INV-0002",
          paid_at: "2026-12-17T08:00:00.000Z",
          started_at: "2026-12-17T07:59:00.000Z",
        },
      ],
    });
  });

  it("lists the latest payments when given no filters", async () => {
    const result = await run({});
    expect(result.payments.map((payment) => payment.reference)).toEqual([
      "AKN-1003",
      "AKN-1002",
      "AKN-1001",
      "AKN-1004",
      "AKN-1005",
    ]);
    expect(result.total_count).toBe(5);
  });

  it("finds payments by payer", async () => {
    expect(await references({ payer: "walk" })).toEqual(["AKN-1004", "AKN-1005"]);
  });

  it("finds payments by an amount in cedis", async () => {
    expect(await references({ amount_ghs: 100 })).toEqual(["AKN-1002", "AKN-1005"]);
    expect(await references({ amount_ghs: 200.0 })).toEqual(["AKN-1001"]);
  });

  it("finds payments by status, written in lower case", async () => {
    expect(await references({ status: "pending" })).toEqual(["AKN-1003"]);
    expect((await run({ status: "failed" })).payments[0]?.status).toBe("failed");
  });

  it("finds payments in a period and says which days it searched", async () => {
    const result = await run({ period: "last_month" });
    expect(result.period).toEqual({ name: "last_month", first_day: "2026-11-01", last_day: "2026-11-30" });
    expect(result.payments.map((payment) => payment.reference)).toEqual(["AKN-1005"]);
    expect(await references({ period: "custom", from: "2026-12-15", to: "2026-12-15" })).toEqual(["AKN-1001"]);
  });

  it("combines filters", async () => {
    expect(await references({ status: "success", amount_ghs: 100, period: "this_month" })).toEqual(["AKN-1002"]);
  });

  it("shows a payment nobody finished with no paid time", async () => {
    expect((await run({ reference: "AKN-1003" })).payments[0]).toMatchObject({
      status: "pending",
      paid_at: null,
      channel: null,
      net: { pesewas: 12_000 },
    });
  });

  it("counts every match beyond the limit", async () => {
    const result = await run({ limit: 1 });
    expect(result.payments).toHaveLength(1);
    expect(result.total_count).toBe(5);
  });

  it("answers an empty list when nothing matches", async () => {
    expect(await run({ reference: "AKN-9999" })).toEqual({ period: null, payments: [], total_count: 0 });
  });

  it("searches only the context's business", async () => {
    const result = await run({ reference: "AKN-1001" }, context(BUSINESS_B));
    expect(result.payments[0]?.amount.pesewas).toBe(77_700);
  });

  it("reports every Paystack status the database can hold", async () => {
    for (const status of Object.values(PaymentStatus)) {
      const source = new InMemoryAgentDataSource({
        ...FIXTURE,
        payments: [{ ...FIXTURE.payments[0]!, status }],
      });
      const result = await run({}, { ...context(), data: source });
      expect(result.payments[0]?.status).toBe(status.toLowerCase());
    }
  });

  it.each([
    [{ amount_ghs: 10.005 }],
    [{ amount_ghs: 0 }],
    [{ amount_ghs: "100" }],
    [{ status: "SUCCESS" }],
    [{ status: "paid" }],
    [{ reference: "" }],
    [{ from: "2026-12-01" }],
    [{ period: "custom" }],
    [{ period: "today", to: "2026-12-18" }],
    [{ limit: 21 }],
    [{ business_id: BUSINESS_B }],
  ])("refuses %j", (args) => {
    expect(findPayment.input.safeParse(args).success).toBe(false);
  });
});
