import { describe, expect, it, vi } from "vitest";
import { InMemoryCustomerStore } from "../customers/customer-store.js";
import { createCreateInvoice } from "../invoices/create-invoice.js";
import { InvoiceError } from "../invoices/errors.js";
import { InMemoryInvoiceStore } from "../invoices/invoice-store.js";
import type { SendReminder } from "../reminders/send-reminder.js";
import { DEFAULT_ACTION_TTL_MS, createActionProposals } from "./action-proposals.js";
import { InMemoryActionStore } from "./action-store.js";
import { ActionError, UNEXPECTED_FAILURE, createAgentActions } from "./agent-actions.js";

const PROPOSED_AT = new Date("2026-12-22T10:00:00.000Z");

async function setup({ sendReminder = vi.fn<SendReminder>() } = {}) {
  let clock = new Date("2026-12-22T10:05:00.000Z");
  const store = new InMemoryActionStore();
  const customers = new InMemoryCustomerStore();
  const kofi = await customers.create({ businessId: "biz_1", name: "Kofi Boateng", email: "kofi@example.com", phone: null });
  const invoices = new InMemoryInvoiceStore(customers);
  const onUnexpectedFailure = vi.fn();
  const actions = createAgentActions({
    store,
    createInvoice: createCreateInvoice({ invoices, now: () => clock }),
    sendReminder,
    now: () => clock,
    onUnexpectedFailure,
  });
  const proposals = createActionProposals({ store });
  const proposeInvoice = (customerId = kofi.id) =>
    proposals.propose(
      "biz_1",
      {
        kind: "create_invoice",
        params: { customerId, amountPesewas: 25_000, description: "Kente", dueDate: "2026-12-29" },
        summary: "Invoice Kofi Boateng GHS 250.00 for Kente, due 29 Dec 2026",
      },
      PROPOSED_AT,
    );
  const proposeReminder = () =>
    proposals.propose("biz_1", { kind: "send_reminder", params: { invoiceId: "inv_9" }, summary: "Remind Kofi" }, PROPOSED_AT);
  return {
    store,
    invoices,
    actions,
    onUnexpectedFailure,
    sendReminder,
    proposeInvoice,
    proposeReminder,
    setClock: (at: Date) => (clock = at),
  };
}

describe("approving an action", () => {
  it("creates the proposed invoice exactly as proposed and records it", async () => {
    const { actions, proposeInvoice, invoices, store } = await setup();
    const { id } = await proposeInvoice();

    const view = await actions.approve("biz_1", id);

    expect(invoices.rows).toEqual([
      expect.objectContaining({ businessId: "biz_1", amountPesewas: 25_000, description: "Kente", status: "OPEN" }),
    ]);
    expect(invoices.rows[0]?.dueDate).toEqual(new Date("2026-12-29T00:00:00.000Z"));
    expect(view).toEqual({
      id,
      kind: "create_invoice",
      summary: "Invoice Kofi Boateng GHS 250.00 for Kente, due 29 Dec 2026",
      state: "executed",
      expiresAt: new Date(PROPOSED_AT.getTime() + DEFAULT_ACTION_TTL_MS).toISOString(),
      result: { invoiceId: "inv_1", invoiceNumber: "INV-0001", amountPesewas: 25_000 },
      failureReason: null,
    });
    expect(store.rows[0]).toMatchObject({ status: "EXECUTED", result: view.result });
  });

  it("sends a proposed reminder", async () => {
    const sendReminder = vi.fn<SendReminder>().mockResolvedValue({
      invoiceId: "inv_9",
      invoiceNumber: "INV-0009",
      sentTo: "kofi@example.com",
      amountDuePesewas: 20_000,
      paymentUrl: null,
    });
    const { actions, proposeReminder } = await setup({ sendReminder });
    const { id } = await proposeReminder();

    const view = await actions.approve("biz_1", id);
    expect(sendReminder).toHaveBeenCalledExactlyOnceWith("biz_1", "inv_9");
    expect(view).toMatchObject({ state: "executed", result: { invoiceNumber: "INV-0009", sentTo: "kofi@example.com" } });
  });

  it("carries out an action once, however many times it is approved at once", async () => {
    const { actions, proposeInvoice, invoices } = await setup();
    const { id } = await proposeInvoice();

    const results = await Promise.allSettled([1, 2, 3].map(() => actions.approve("biz_1", id)));

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected").map((result) => result.reason.code)).toEqual([
      "ACTION_ALREADY_DECIDED",
      "ACTION_ALREADY_DECIDED",
    ]);
    expect(invoices.rows).toHaveLength(1);
  });

  it("tells a second approval what became of the first", async () => {
    const { actions, proposeInvoice } = await setup();
    const { id } = await proposeInvoice();
    await actions.approve("biz_1", id);

    const again = actions.approve("biz_1", id);
    await expect(again).rejects.toBeInstanceOf(ActionError);
    await expect(again).rejects.toMatchObject({ code: "ACTION_ALREADY_DECIDED", action: { state: "executed" } });
  });

  it("refuses once the approval window has closed, and changes nothing", async () => {
    const { actions, proposeInvoice, invoices, setClock } = await setup();
    const { id, expiresAt } = await proposeInvoice();
    setClock(expiresAt);

    await expect(actions.approve("biz_1", id)).rejects.toMatchObject({ code: "ACTION_EXPIRED", action: { state: "expired" } });
    expect(invoices.rows).toEqual([]);
  });

  it("refuses another business's action as if it did not exist", async () => {
    const { actions, proposeInvoice, invoices } = await setup();
    const { id } = await proposeInvoice();
    await expect(actions.approve("biz_2", id)).rejects.toMatchObject({ code: "ACTION_NOT_FOUND" });
    expect(invoices.rows).toEqual([]);
  });

  it("records a change that can no longer be made as failed, in the owner's words", async () => {
    const sendReminder = vi.fn<SendReminder>().mockRejectedValue(new InvoiceError("INVOICE_NOT_PAYABLE", "INV-0009 is not waiting for a payment, so no reminder was sent."));
    const { actions, proposeReminder, store, onUnexpectedFailure } = await setup({ sendReminder });
    const { id } = await proposeReminder();

    expect(await actions.approve("biz_1", id)).toMatchObject({
      state: "failed",
      result: null,
      failureReason: "INV-0009 is not waiting for a payment, so no reminder was sent.",
    });
    expect(store.rows[0]?.status).toBe("FAILED");
    expect(onUnexpectedFailure).not.toHaveBeenCalled();
  });

  it("hides an unexpected failure from the owner, reports it, and never retries", async () => {
    const boom = new Error("connection reset");
    const sendReminder = vi.fn<SendReminder>().mockRejectedValue(boom);
    const { actions, proposeReminder, onUnexpectedFailure } = await setup({ sendReminder });
    const { id } = await proposeReminder();

    expect(await actions.approve("biz_1", id)).toMatchObject({ state: "failed", failureReason: UNEXPECTED_FAILURE });
    expect(onUnexpectedFailure).toHaveBeenCalledWith(boom, expect.objectContaining({ id }));
    await expect(actions.approve("biz_1", id)).rejects.toMatchObject({ code: "ACTION_ALREADY_DECIDED" });
    expect(sendReminder).toHaveBeenCalledOnce();
  });

  it("re-validates stored params before acting on them", async () => {
    const { actions, proposeInvoice, store, invoices, onUnexpectedFailure } = await setup();
    const { id } = await proposeInvoice();
    store.rows[0] = { ...store.rows[0]!, params: { customerId: "cus_1", amountPesewas: -1, description: null, dueDate: null } };

    expect(await actions.approve("biz_1", id)).toMatchObject({ state: "failed", failureReason: UNEXPECTED_FAILURE });
    expect(invoices.rows).toEqual([]);
    expect(onUnexpectedFailure).toHaveBeenCalledOnce();
  });

  it("fails cleanly when the customer is gone", async () => {
    const { actions, proposeInvoice } = await setup();
    const { id } = await proposeInvoice("cus_missing");
    expect(await actions.approve("biz_1", id)).toMatchObject({ state: "failed", failureReason: "That customer does not exist." });
  });
});

describe("declining an action", () => {
  it("records the decision and carries nothing out", async () => {
    const { actions, proposeInvoice, invoices } = await setup();
    const { id } = await proposeInvoice();

    expect(await actions.decline("biz_1", id)).toMatchObject({ id, state: "declined", result: null });
    expect(invoices.rows).toEqual([]);
    await expect(actions.approve("biz_1", id)).rejects.toMatchObject({ code: "ACTION_ALREADY_DECIDED", action: { state: "declined" } });
  });

  it("can tidy away an expired action", async () => {
    const { actions, proposeInvoice, setClock } = await setup();
    const { id, expiresAt } = await proposeInvoice();
    setClock(new Date(expiresAt.getTime() + 1));
    expect((await actions.decline("biz_1", id)).state).toBe("declined");
  });

  it("refuses an action that was already approved", async () => {
    const { actions, proposeInvoice } = await setup();
    const { id } = await proposeInvoice();
    await actions.approve("biz_1", id);
    await expect(actions.decline("biz_1", id)).rejects.toMatchObject({ code: "ACTION_ALREADY_DECIDED" });
  });

  it("refuses an action that does not exist", async () => {
    const { actions } = await setup();
    await expect(actions.decline("biz_1", "act_404")).rejects.toMatchObject({ code: "ACTION_NOT_FOUND" });
  });
});
