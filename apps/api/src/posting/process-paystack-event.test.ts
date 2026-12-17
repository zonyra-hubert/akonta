import { EntrySide, InvoiceStatus, JournalSource, PaymentStatus, PaystackEventStatus } from "@akonta/db";
import type { LedgerService } from "@akonta/ledger";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { inMemoryLedger } from "../testing/ledger.js";
import { chargeSuccessEvent } from "../testing/webhooks.js";
import { createProcessPaystackEvent, type ProcessPaystackEvent } from "./process-paystack-event.js";
import { InMemoryPostingStore } from "./posting-store.js";

const REFERENCE = "akt-mj3k2c1x-9f2c4e7a1b3d5f60a8c2";

let store: InMemoryPostingStore;
let ledger: ReturnType<typeof inMemoryLedger>;
let process: ProcessPaystackEvent;

beforeEach(() => {
  store = new InMemoryPostingStore();
  ledger = inMemoryLedger("biz_1", "biz_2");
  process = createProcessPaystackEvent({ store, ledger: ledger.ledger });
});

/** Stores a charge.success for biz_1, as the webhook receiver would have. */
function storeCharge(data: Record<string, unknown> = {}, id = "evt_1") {
  return store.addEvent({ ...storeChargeRow(data), id });
}

function startedPayment(overrides: Partial<Parameters<InMemoryPostingStore["addPayment"]>[0]> = {}) {
  return store.addPayment({ businessId: "biz_1", reference: REFERENCE, amountPesewas: 2_500, ...overrides });
}

describe("processPaystackEvent: booking a charge", () => {
  it("posts the journal entry, settles the payment and marks the event PROCESSED", async () => {
    const pending = startedPayment();
    storeCharge();

    const outcome = await process("evt_1");

    const [entry] = ledger.repository.entries;
    expect(outcome).toEqual({ kind: "posted", paymentId: pending.id, journalEntryId: entry?.id, entryCreated: true });
    expect(entry).toMatchObject({
      businessId: "biz_1",
      source: JournalSource.PAYMENT,
      idempotencyKey: `paystack:charge.success:${REFERENCE}`,
      occurredAt: new Date("2026-12-11T10:15:22.000Z"),
    });
    expect(entry?.lines.map((line) => [line.accountCode, line.side, line.amountPesewas])).toEqual([
      ["1010", EntrySide.DEBIT, 2_451],
      ["6100", EntrySide.DEBIT, 49],
      ["4000", EntrySide.CREDIT, 2_500],
    ]);
    expect(store.payments[0]).toMatchObject({
      status: PaymentStatus.SUCCESS,
      feesPesewas: 49,
      channel: "mobile_money",
      paidAt: new Date("2026-12-11T10:15:22.000Z"),
      journalEntryId: entry?.id,
    });
    expect(store.events[0]).toMatchObject({ status: PaystackEventStatus.PROCESSED, failureReason: null });
  });

  it("records a payment that did not start in Akonta, such as a Paystack payment page", async () => {
    storeCharge();

    const outcome = await process("evt_1");

    expect(outcome.kind).toBe("posted");
    expect(store.payments).toEqual([
      expect.objectContaining({
        businessId: "biz_1",
        reference: REFERENCE,
        amountPesewas: 2_500,
        payerEmail: "ama@example.com",
        status: PaymentStatus.SUCCESS,
      }),
    ]);
  });

  it("uses the time the event arrived when Paystack sent no payment time", async () => {
    const receivedAt = new Date("2026-12-12T09:00:00Z");
    store.addEvent({ ...storeChargeRow({ paid_at: null }), receivedAt });

    await process("evt_1");

    expect(ledger.repository.entries[0]?.occurredAt).toEqual(receivedAt);
    expect(store.payments[0]?.paidAt).toEqual(receivedAt);
  });

  it("books a charge without a fee with two lines", async () => {
    storeCharge({ fees: 0 });
    await process("evt_1");
    expect(ledger.repository.entries[0]?.lines).toHaveLength(2);
  });

  it("only ever posts once for an event, however often it runs", async () => {
    startedPayment();
    storeCharge();

    const first = await process("evt_1");
    const second = await process("evt_1");

    expect(first.kind).toBe("posted");
    expect(second).toEqual({ kind: "skipped", reason: "The event is already PROCESSED." });
    expect(ledger.repository.entries).toHaveLength(1);
  });

  it("finishes the job after a crash between posting and settling, without a second entry", async () => {
    startedPayment();
    storeCharge();
    const settle = vi.spyOn(store, "settlePayment").mockRejectedValueOnce(new Error("connection reset"));

    await expect(process("evt_1")).rejects.toThrow("connection reset");
    expect(store.events[0]?.status).toBe(PaystackEventStatus.RECEIVED);

    const retry = await process("evt_1");

    expect(retry).toMatchObject({ kind: "posted", entryCreated: false });
    expect(ledger.repository.entries).toHaveLength(1);
    expect(settle).toHaveBeenCalledTimes(2);
    expect(store.payments[0]?.status).toBe(PaymentStatus.SUCCESS);
  });

  it("books a second event for the same reference onto the existing entry", async () => {
    startedPayment();
    storeCharge({}, "evt_1");
    storeCharge({}, "evt_2");

    await process("evt_1");
    const second = await process("evt_2");

    expect(second).toMatchObject({ kind: "posted", entryCreated: false });
    expect(ledger.repository.entries).toHaveLength(1);
  });
});

describe("processPaystackEvent: payments for an invoice", () => {
  const paidAt = new Date("2026-12-11T10:15:22.000Z");

  it("marks the invoice PAID, at the time the customer paid", async () => {
    store.addInvoice({ id: "inv_1", amountPesewas: 2_500 });
    startedPayment({ invoiceId: "inv_1" });
    storeCharge();

    await process("evt_1");

    expect(store.invoices[0]).toEqual({
      id: "inv_1",
      status: InvoiceStatus.PAID,
      amountPesewas: 2_500,
      amountPaidPesewas: 2_500,
      paidAt,
    });
  });

  it("books invoice revenue once, when the money arrives", async () => {
    store.addInvoice({ id: "inv_1", amountPesewas: 2_500 });
    startedPayment({ invoiceId: "inv_1" });
    storeCharge();
    await process("evt_1");

    const revenue = ledger.repository.entries.flatMap((entry) => entry.lines.filter((line) => line.accountCode === "4000"));
    expect(revenue.map((line) => line.amountPesewas)).toEqual([2_500]);
  });

  it("keeps an invoice OPEN until it is covered", async () => {
    store.addInvoice({ id: "inv_1", amountPesewas: 6_000 });
    startedPayment({ invoiceId: "inv_1" });
    storeCharge();
    await process("evt_1");
    expect(store.invoices[0]).toMatchObject({ status: InvoiceStatus.OPEN, amountPaidPesewas: 2_500, paidAt: null });
  });

  it("credits the invoice once, however many events confirm the payment", async () => {
    store.addInvoice({ id: "inv_1", amountPesewas: 6_000 });
    startedPayment({ invoiceId: "inv_1" });
    storeCharge({}, "evt_1");
    storeCharge({}, "evt_2");
    await process("evt_1");
    await process("evt_2");
    expect(store.invoices[0]?.amountPaidPesewas).toBe(2_500);
  });

  it("credits the invoice when a retry finishes a job that crashed after posting", async () => {
    store.addInvoice({ id: "inv_1", amountPesewas: 2_500 });
    startedPayment({ invoiceId: "inv_1" });
    storeCharge();
    vi.spyOn(store, "settlePayment").mockRejectedValueOnce(new Error("connection reset"));

    await expect(process("evt_1")).rejects.toThrow("connection reset");
    expect(store.invoices[0]?.status).toBe(InvoiceStatus.OPEN);
    await process("evt_1");
    expect(store.invoices[0]).toMatchObject({ status: InvoiceStatus.PAID, amountPaidPesewas: 2_500 });
  });

  it("records money for a VOID invoice without reopening or paying it", async () => {
    store.addInvoice({ id: "inv_1", amountPesewas: 2_500, status: InvoiceStatus.VOID });
    startedPayment({ invoiceId: "inv_1" });
    storeCharge();
    expect((await process("evt_1")).kind).toBe("posted");
    expect(store.invoices[0]).toMatchObject({ status: InvoiceStatus.VOID, amountPaidPesewas: 2_500, paidAt: null });
  });

  it("leaves the invoice alone when the charge is refused", async () => {
    store.addInvoice({ id: "inv_1", amountPesewas: 9_900 });
    startedPayment({ invoiceId: "inv_1", amountPesewas: 9_900 });
    storeCharge();
    expect((await process("evt_1")).kind).toBe("failed");
    expect(store.invoices[0]).toMatchObject({ status: InvoiceStatus.OPEN, amountPaidPesewas: 0 });
  });
});

describe("processPaystackEvent: events it leaves alone", () => {
  it("skips an id with no stored event", async () => {
    expect(await process("evt_missing")).toEqual({ kind: "skipped", reason: "No stored event has this id." });
  });

  it("skips an event another run already closed", async () => {
    store.addEvent({ ...storeChargeRow(), status: PaystackEventStatus.FAILED });
    expect(await process("evt_1")).toEqual({ kind: "skipped", reason: "The event is already FAILED." });
    expect(ledger.repository.entries).toHaveLength(0);
  });

  it.each(["transfer.success", "charge.dispute.create", "subscription.create"])(
    "marks %s IGNORED without touching the ledger",
    async (eventType) => {
      store.addEvent({ ...storeChargeRow(), eventType });

      expect(await process("evt_1")).toEqual({ kind: "ignored", reason: `${eventType} events are not booked.` });
      expect(store.events[0]).toMatchObject({ status: PaystackEventStatus.IGNORED, failureReason: null });
      expect(ledger.repository.entries).toHaveLength(0);
    },
  );
});

describe("processPaystackEvent: charges it refuses", () => {
  async function expectFailed(reason: RegExp) {
    const outcome = await process("evt_1");
    expect(outcome.kind).toBe("failed");
    expect(store.events[0]?.status).toBe(PaystackEventStatus.FAILED);
    expect(store.events[0]?.failureReason).toMatch(reason);
    expect(ledger.repository.entries).toHaveLength(0);
    return outcome;
  }

  it("fails a body that is not a usable charge", async () => {
    storeCharge({ amount: 25.5 });
    await expectFailed(/^data\.amount:/);
  });

  it("fails a charge in a currency the business does not hold", async () => {
    storeCharge({ currency: "NGN" });
    await expectFailed(/Only GHS is booked; this charge is in NGN/);
  });

  it("fails a charge for a different amount than the payment we started", async () => {
    startedPayment({ amountPesewas: 250_000 });
    storeCharge();
    await expectFailed(/Paystack charged GHS 25\.00 but payment pay_1 was started for GHS 2,500\.00/);
    expect(store.payments[0]?.status).toBe(PaymentStatus.PENDING);
  });

  it("fails a charge whose currency differs from the payment we started", async () => {
    startedPayment({ currency: "USD" });
    storeCharge();
    await expectFailed(/is in USD but Paystack charged in GHS/);
  });

  it("fails a charge for a payment that was already reversed", async () => {
    startedPayment({ status: PaymentStatus.REVERSED });
    storeCharge();
    await expectFailed(/was reversed/);
  });

  it("fails a fee that swallows the whole payment", async () => {
    storeCharge({ fees: 2_500 });
    await expectFailed(/not less than the payment/);
  });

  it("fails an event whose stored reference disagrees with its body", async () => {
    store.addEvent({ ...storeChargeRow(), reference: "akt-something-else" });
    await expectFailed(/stored for reference akt-something-else/);
  });

  it("fails when the ledger refuses, e.g. a business without a chart of accounts", async () => {
    store.addEvent({ ...storeChargeRow(), businessId: "biz_without_books" });
    await expectFailed(/The ledger refused the entry: Unknown account code/);
  });

  it("fails a payment already linked to a different journal entry", async () => {
    startedPayment({ status: PaymentStatus.SUCCESS, journalEntryId: "je_manual" });
    storeCharge();
    const outcome = await process("evt_1");
    expect(outcome).toEqual({ kind: "failed", reason: "Payment pay_1 is already linked to journal entry je_manual." });
  });
});

describe("processPaystackEvent: failures worth retrying", () => {
  it("throws, leaving the event RECEIVED, when the ledger is unreachable", async () => {
    const down: LedgerService = { postEntry: async () => Promise.reject(new Error("ECONNREFUSED")) };
    process = createProcessPaystackEvent({ store, ledger: down });
    storeCharge();

    await expect(process("evt_1")).rejects.toThrow("ECONNREFUSED");
    expect(store.events[0]).toMatchObject({ status: PaystackEventStatus.RECEIVED, failureReason: null });
  });

  it("throws when the event cannot be read", async () => {
    vi.spyOn(store, "findEvent").mockRejectedValueOnce(new Error("timeout"));
    await expect(process("evt_1")).rejects.toThrow("timeout");
  });
});

/** The row storeCharge would add, without adding it, so a test can override fields first. */
function storeChargeRow(data: Record<string, unknown> = {}) {
  const payload = chargeSuccessEvent(data);
  return { id: "evt_1", businessId: "biz_1", eventType: payload.event, reference: REFERENCE, payload };
}
