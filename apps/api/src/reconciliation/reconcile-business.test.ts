import { ReconciliationIssueKind, ReconciliationRunStatus } from "@akonta/db";
import { PaystackError, type PaystackSettlementTransaction } from "@akonta/paystack";
import { describe, expect, it, vi } from "vitest";
import { PaystackConnectionError } from "../paystack/connection-service.js";
import { FakePaystack, TEST_SECRET_KEY } from "../testing/paystack.js";
import { createReconcileBusiness, failureReason, periodEndingAt } from "./reconcile-business.js";
import { InMemoryReconciliationStore } from "./reconciliation-store.js";

const NOW = new Date("2026-12-15T06:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);

function tx(reference: string, amountPesewas: number, feesPesewas: number): PaystackSettlementTransaction {
  return { reference, status: "success", currency: "GHS", amountPesewas, feesPesewas, channel: "card", paidAt: daysAgo(5) };
}

/** biz_1 connected to a fake Paystack with one settlement of two payments, both booked. */
function setup() {
  const paystack = new FakePaystack();
  paystack.validKeys.add(TEST_SECRET_KEY);
  paystack.settlements.push({
    id: "st_1",
    status: "success",
    currency: "GHS",
    netPesewas: 30_000 - 882 + 20_000 - 588,
    feesPesewas: 1_470,
    grossPesewas: 50_000,
    settledAt: daysAgo(4),
  });
  paystack.settlementTransactions.set("st_1", [tx("akt-aaa111", 30_000, 882), tx("akt-bbb222", 20_000, 588)]);

  const store = new InMemoryReconciliationStore();
  store.bookings.push(
    { businessId: "biz_1", reference: "akt-aaa111", grossPesewas: 30_000, feesPesewas: 882, occurredAt: daysAgo(5) },
    { businessId: "biz_1", reference: "akt-bbb222", grossPesewas: 20_000, feesPesewas: 588, occurredAt: daysAgo(5) },
  );
  const clientFor = vi.fn(async (_businessId: string) => paystack.createClient(TEST_SECRET_KEY));
  const onUnexpectedError = vi.fn();
  const reconcile = createReconcileBusiness({ store, clientFor, now: () => NOW, onUnexpectedError });
  return { paystack, store, clientFor, reconcile, onUnexpectedError };
}

describe("periodEndingAt", () => {
  it("covers the given number of days up to the end", () => {
    expect(periodEndingAt(NOW, 14)).toEqual({ start: new Date("2026-12-01T06:00:00.000Z"), end: NOW });
  });
});

describe("reconcileBusiness", () => {
  it("records a completed run with no issues when Paystack and the books agree", async () => {
    const { reconcile, store, clientFor } = setup();

    await expect(reconcile("biz_1")).resolves.toEqual({
      runId: "run_1",
      businessId: "biz_1",
      status: ReconciliationRunStatus.COMPLETED,
      settlementsChecked: 1,
      transactionsChecked: 2,
      issueCount: 0,
    });
    expect(clientFor).toHaveBeenCalledWith("biz_1");
    expect(await store.latestRun("biz_1")).toMatchObject({
      status: ReconciliationRunStatus.COMPLETED,
      periodStart: daysAgo(14),
      periodEnd: NOW,
      issueCount: 0,
      finishedAt: NOW,
      failureReason: null,
      issues: [],
    });
  });

  it("stores every mismatch it finds", async () => {
    const { reconcile, store } = setup();
    store.bookings.splice(1, 1); // akt-bbb222 never reached the books
    store.bookings.push({ businessId: "biz_1", reference: "akt-ccc333", grossPesewas: 9_000, feesPesewas: 0, occurredAt: daysAgo(6) });

    const summary = await reconcile("biz_1");

    expect(summary.issueCount).toBe(2);
    const run = await store.latestRun("biz_1");
    expect(run?.issues.map((i) => [i.kind, i.reference])).toEqual([
      [ReconciliationIssueKind.MISSING_IN_LEDGER, "akt-bbb222"],
      [ReconciliationIssueKind.NOT_SETTLED, "akt-ccc333"],
    ]);
  });

  it("does not expect payments booked within the settlement grace to be settled yet", async () => {
    const { reconcile, store } = setup();
    store.bookings.push({ businessId: "biz_1", reference: "akt-new000", grossPesewas: 5_000, feesPesewas: 0, occurredAt: daysAgo(2) });
    await expect(reconcile("biz_1")).resolves.toMatchObject({ issueCount: 0 });
  });

  it("never reads another business's bookings", async () => {
    const { reconcile, store } = setup();
    // biz_1's booking of akt-bbb222 is gone; biz_2 happens to hold one under the same reference.
    store.bookings.splice(1, 1);
    store.bookings.push(
      { businessId: "biz_2", reference: "akt-bbb222", grossPesewas: 20_000, feesPesewas: 588, occurredAt: daysAgo(5) },
      { businessId: "biz_2", reference: "akt-zzz999", grossPesewas: 5_000, feesPesewas: 0, occurredAt: daysAgo(6) },
    );

    await reconcile("biz_1");

    const run = await store.latestRun("biz_1");
    expect(run?.issues.map((i) => [i.kind, i.reference])).toEqual([[ReconciliationIssueKind.MISSING_IN_LEDGER, "akt-bbb222"]]);
  });

  it("walks every page of settlements and of each settlement's transactions", async () => {
    const { paystack } = setup();
    const store = new InMemoryReconciliationStore();
    const many = Array.from({ length: 150 }, (_, i) => tx(`akt-${String(i).padStart(6, "0")}`, 1_000, 0));
    paystack.settlementTransactions.set("st_1", many);
    paystack.settlements[0] = { ...paystack.settlements[0]!, netPesewas: 150_000 };

    const reconcile = createReconcileBusiness({
      store,
      clientFor: async () => paystack.createClient(TEST_SECRET_KEY),
      now: () => NOW,
    });
    const summary = await reconcile("biz_1");

    expect(summary).toMatchObject({ transactionsChecked: 150, issueCount: 150 });
    expect(paystack.listCalls).toEqual(["settlements:1", "transactions:st_1:1", "transactions:st_1:2"]);
  });

  it("only asks Paystack for settlements inside the period", async () => {
    const { reconcile, paystack, store } = setup();
    paystack.settlements.push({ ...paystack.settlements[0]!, id: "st_old", settledAt: daysAgo(20) });
    paystack.settlements.push({ ...paystack.settlements[0]!, id: "st_now", settledAt: NOW });

    await expect(reconcile("biz_1")).resolves.toMatchObject({ settlementsChecked: 1 });
    expect(store.runs).toHaveLength(1);
  });

  it("records a failed run and rethrows when Paystack is down", async () => {
    const { reconcile, paystack, store, onUnexpectedError } = setup();
    paystack.failWith = new PaystackError("UNAVAILABLE", "timeout");

    await expect(reconcile("biz_1")).rejects.toBe(paystack.failWith);

    expect(await store.latestRun("biz_1")).toMatchObject({
      status: ReconciliationRunStatus.FAILED,
      finishedAt: NOW,
      failureReason: "Paystack did not respond while we fetched settlements. It will be tried again.",
      issues: [],
    });
    expect(onUnexpectedError).not.toHaveBeenCalled();
  });

  it("records a failed run when the business has disconnected Paystack", async () => {
    const { store } = setup();
    const reconcile = createReconcileBusiness({
      store,
      clientFor: async () => {
        throw new PaystackConnectionError("NOT_CONNECTED", "Connect Paystack before taking payments.");
      },
      now: () => NOW,
    });

    await expect(reconcile("biz_1")).rejects.toBeInstanceOf(PaystackConnectionError);
    expect((await store.latestRun("biz_1"))?.failureReason).toMatch(/not connected/);
  });

  it("keeps internal error messages out of the stored reason and reports them", async () => {
    const { store, paystack, onUnexpectedError } = setup();
    const failure = new Error("connection to 10.0.0.5:5432 refused");
    const reconcile = createReconcileBusiness({
      store: Object.assign(store, { findBookings: async () => Promise.reject(failure) }),
      clientFor: async () => paystack.createClient(TEST_SECRET_KEY),
      now: () => NOW,
      onUnexpectedError,
    });

    await expect(reconcile("biz_1")).rejects.toBe(failure);
    const run = await store.latestRun("biz_1");
    expect(run?.failureReason).not.toContain("10.0.0.5");
    expect(onUnexpectedError).toHaveBeenCalledWith(failure, "biz_1");
  });

  it("rejects nonsense settings up front", () => {
    const store = new InMemoryReconciliationStore();
    const clientFor = async () => new FakePaystack().createClient(TEST_SECRET_KEY);
    expect(() => createReconcileBusiness({ store, clientFor, periodDays: 0 })).toThrow(RangeError);
    expect(() => createReconcileBusiness({ store, clientFor, settlementGraceDays: -1 })).toThrow(RangeError);
  });
});

describe("failureReason", () => {
  it.each([
    [new PaystackError("AUTHENTICATION_FAILED", "Invalid key", 401), /Reconnect Paystack/],
    [new PaystackError("TOO_MANY_PAGES", "long"), /too many settlements/],
    [new PaystackError("INVALID_RESPONSE", "bad"), /could not read/],
    [new PaystackConnectionError("KEY_REJECTED", "Paystack did not accept that secret key."), /did not accept/],
    [new TypeError("x is undefined"), /our side/],
  ])("explains %s", (error, expected) => {
    expect(failureReason(error)).toMatch(expected);
  });
});
