import { describe, expect, it, vi } from "vitest";
import { ApiError, type AgentAction } from "@/lib/api/client";
import { decideAgentAction, describeOutcome } from "./action-decisions";

const base: AgentAction = {
  id: "act_1",
  kind: "create_invoice",
  summary: "Invoice Kofi Boateng GHS 250.00",
  state: "executed",
  expiresAt: "2026-12-22T10:15:00.000Z",
  result: { invoiceId: "inv_2", invoiceNumber: "INV-0002", amountPesewas: 25_000 },
  failureReason: null,
};

function api(outcome: AgentAction | Error) {
  const answer = () => (outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome));
  return { approveAction: vi.fn(answer), declineAction: vi.fn(answer) };
}

describe("describeOutcome", () => {
  it("names the invoice it created and links to it", () => {
    expect(describeOutcome(base)).toEqual({ status: "done", message: "Invoice INV-0002 for GHS 250.00 created.", invoiceId: "inv_2" });
  });

  it("says where a reminder went, and whether it had a link", () => {
    const reminder: AgentAction = {
      ...base,
      kind: "send_reminder",
      result: { invoiceId: "inv_1", invoiceNumber: "INV-0001", sentTo: "kofi@example.com", amountDuePesewas: 20_000, paymentUrl: "https://pay" },
    };
    expect(describeOutcome(reminder)).toEqual({
      status: "done",
      message: "Reminder for INV-0001 (GHS 200.00) sent to kofi@example.com with a link to pay.",
    });
    const noLink = { ...reminder, result: { ...reminder.result!, paymentUrl: null } } as AgentAction;
    expect(describeOutcome(noLink).message).toMatch(/without a payment link, as Paystack is not connected\.$/);
  });

  it("passes on why it could not be done", () => {
    expect(describeOutcome({ ...base, state: "failed", result: null, failureReason: "INV-0001 is not waiting for a payment." })).toEqual({
      status: "not_done",
      message: "INV-0001 is not waiting for a payment.",
    });
  });

  it("confirms a decline changed nothing", () => {
    expect(describeOutcome({ ...base, state: "declined", result: null })).toEqual({
      status: "declined",
      message: "Declined. Nothing was changed.",
    });
  });

  it("never claims success for an action that is not executed", () => {
    expect(describeOutcome({ ...base, state: "approved" }).status).toBe("not_done");
    expect(describeOutcome({ ...base, result: null }).status).toBe("not_done");
  });
});

describe("decideAgentAction", () => {
  it("approves or declines as asked", async () => {
    const client = api(base);
    await decideAgentAction(client, "act_1", "approve");
    expect(client.approveAction).toHaveBeenCalledWith("act_1");
    expect(client.declineAction).not.toHaveBeenCalled();
    await decideAgentAction(client, "act_1", "decline");
    expect(client.declineAction).toHaveBeenCalledWith("act_1");
  });

  it.each(["ACTION_EXPIRED", "ACTION_ALREADY_DECIDED", "ACTION_NOT_FOUND"])("reports %s as final, in the API's words", async (code) => {
    const outcome = await decideAgentAction(api(new ApiError(410, code, "This has expired.")), "act_1", "approve");
    expect(outcome).toEqual({ status: "not_done", message: "This has expired." });
  });

  it("lets the owner retry when the API could not be reached", async () => {
    const outcome = await decideAgentAction(api(new ApiError(0, "NETWORK_ERROR", "We could not reach the Akonta API.")), "act_1", "approve");
    expect(outcome).toEqual({ status: "error", message: "That did not go through. Check your connection and try again." });
  });

  it("keeps unexpected errors out of the owner's sight", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const outcome = await decideAgentAction(api(new Error("socket hang up")), "act_1", "decline");
    expect(outcome.status).toBe("error");
    expect(outcome.message).not.toMatch(/socket/);
    spy.mockRestore();
  });
});
