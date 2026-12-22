import { formatGhs } from "@akonta/ledger";
import { ApiError, type AgentAction, type UserApi } from "@/lib/api/client";

/** What the owner decided on a proposal card. */
export type Decision = "approve" | "decline";

/**
 * How a decision came out, in the owner's words, for the card to show in place of its buttons.
 * - `done`: carried out (`invoiceId` set when it created an invoice, to link to it).
 * - `declined`: nothing was changed, as asked.
 * - `not_done`: approved, but it could no longer be done, or was too late, or already decided.
 * - `error`: the decision itself did not reach the API; the owner can try again.
 */
export type DecisionOutcome =
  | { readonly status: "done"; readonly message: string; readonly invoiceId?: string }
  | { readonly status: "declined" | "not_done" | "error"; readonly message: string };

/** Codes that mean the decision was heard but the action is out of reach: no point retrying. */
const FINAL_CODES = new Set(["ACTION_EXPIRED", "ACTION_ALREADY_DECIDED", "ACTION_NOT_FOUND"]);

const UNREACHABLE = "That did not go through. Check your connection and try again.";

/** Sends the decision and puts the result into words. Never throws. */
export async function decideAgentAction(
  api: Pick<UserApi, "approveAction" | "declineAction">,
  actionId: string,
  decision: Decision,
): Promise<DecisionOutcome> {
  try {
    const action = decision === "approve" ? await api.approveAction(actionId) : await api.declineAction(actionId);
    return describeOutcome(action);
  } catch (error) {
    if (error instanceof ApiError && FINAL_CODES.has(error.code)) return { status: "not_done", message: error.message };
    if (error instanceof ApiError && error.status > 0 && error.status < 500) return { status: "error", message: error.message };
    if (!(error instanceof ApiError)) console.error(error);
    return { status: "error", message: UNREACHABLE };
  }
}

/** The action as the API returned it, in words. */
export function describeOutcome(action: AgentAction): DecisionOutcome {
  if (action.state === "declined") return { status: "declined", message: "Declined. Nothing was changed." };
  if (action.state === "failed") {
    return { status: "not_done", message: action.failureReason ?? "This could not be done." };
  }
  if (action.state !== "executed" || action.result === null) {
    return { status: "not_done", message: "This was not done." };
  }
  const { result } = action;
  if ("sentTo" in result) {
    const link = result.paymentUrl ? " with a link to pay" : " without a payment link, as Paystack is not connected";
    return {
      status: "done",
      message: `Reminder for ${result.invoiceNumber} (${formatGhs(result.amountDuePesewas)}) sent to ${result.sentTo}${link}.`,
    };
  }
  return {
    status: "done",
    message: `Invoice ${result.invoiceNumber} for ${formatGhs(result.amountPesewas)} created.`,
    invoiceId: result.invoiceId,
  };
}
