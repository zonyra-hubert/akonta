import { parseActionProposal, type ActionKind, type ActionProposal } from "@akonta/agent";
import { AgentActionStatus, type Prisma } from "@akonta/db";
import type { CreateInvoice } from "../invoices/create-invoice.js";
import { InvoiceError } from "../invoices/errors.js";
import type { SendReminder } from "../reminders/send-reminder.js";
import type { ActionOutcome, ActionStore, StoredAction } from "./action-store.js";

/** Where an action stands, as the owner sees it. `expired`: still pending, too late to approve. */
export type ActionState = "pending" | "expired" | "declined" | "approved" | "executed" | "failed";

/** An action as the API returns it. */
export interface ActionView {
  readonly id: string;
  readonly kind: ActionKind;
  readonly summary: string;
  readonly state: ActionState;
  readonly expiresAt: string;
  /** What carrying it out produced, once executed: e.g. the new invoice's id and number. */
  readonly result: unknown;
  /** Why carrying it out failed, in the owner's words. */
  readonly failureReason: string | null;
}

export type ActionErrorCode =
  /** No such action for this business. */
  | "ACTION_NOT_FOUND"
  /** The approval window closed; the owner can ask the agent again. */
  | "ACTION_EXPIRED"
  /** Someone already approved or declined it: a second tap, or another tab. */
  | "ACTION_ALREADY_DECIDED";

/** An approval or decline that cannot happen. The message is for the owner. */
export class ActionError extends Error {
  constructor(
    readonly code: ActionErrorCode,
    message: string,
    /** The action as it stands, when there is one. */
    readonly action?: ActionView,
  ) {
    super(message);
    this.name = "ActionError";
  }
}

export interface AgentActions {
  /**
   * Approves a pending action and carries it out, at most once. Resolves with the action
   * `executed`, or `failed` with a reason when the change could no longer be made (the invoice
   * was paid in the meantime, say).
   *
   * @throws ActionError if it does not exist, has expired or was already decided.
   */
  approve(businessId: string, actionId: string): Promise<ActionView>;
  /**
   * Declines a pending action, expired or not. Nothing is carried out.
   *
   * @throws ActionError if it does not exist or was already decided.
   */
  decline(businessId: string, actionId: string): Promise<ActionView>;
}

export interface AgentActionsOptions {
  readonly store: ActionStore;
  readonly createInvoice: CreateInvoice;
  readonly sendReminder: SendReminder;
  readonly now?: () => Date;
  /** Told about failures that are not the owner's to fix, for logs. */
  readonly onUnexpectedFailure?: (error: unknown, action: StoredAction) => void;
}

/** What the owner reads when carrying out failed for a reason they cannot act on. */
export const UNEXPECTED_FAILURE = "Something went wrong on our side, so this was not done. You can ask Akonta again.";

/**
 * Carries out what the agent proposed, once the owner approves it.
 *
 * Approval is a claim: one conditional update moves the action from PENDING to APPROVED, and
 * only the request that made that move carries it out. A double tap, a retry or a second tab
 * finds it already decided. If the process dies after claiming, the action stays APPROVED and is
 * never retried: a missing invoice can be asked for again, a duplicate one is a real mistake.
 */
export function createAgentActions({
  store,
  createInvoice,
  sendReminder,
  now = () => new Date(),
  onUnexpectedFailure,
}: AgentActionsOptions): AgentActions {
  async function refuse(businessId: string, actionId: string, at: Date): Promise<never> {
    const action = await store.find(businessId, actionId);
    if (!action) throw new ActionError("ACTION_NOT_FOUND", "That action does not exist.");
    const view = toActionView(action, at);
    if (view.state === "expired") {
      throw new ActionError("ACTION_EXPIRED", "This has expired, so it was not done. Ask Akonta again if you still want it.", view);
    }
    throw new ActionError("ACTION_ALREADY_DECIDED", "This has already been dealt with.", view);
  }

  async function carryOut(action: StoredAction): Promise<ActionOutcome> {
    try {
      const proposal = parseActionProposal({ kind: action.kind, params: action.params, summary: action.summary });
      return { status: "EXECUTED", result: await execute(action.businessId, proposal) };
    } catch (error) {
      if (error instanceof InvoiceError) return { status: "FAILED", failureReason: error.message };
      onUnexpectedFailure?.(error, action);
      return { status: "FAILED", failureReason: UNEXPECTED_FAILURE };
    }
  }

  async function execute(businessId: string, proposal: ActionProposal): Promise<Prisma.InputJsonObject> {
    switch (proposal.kind) {
      case "create_invoice": {
        const invoice = await createInvoice(businessId, proposal.params);
        return { invoiceId: invoice.id, invoiceNumber: invoice.number, amountPesewas: invoice.amountPesewas };
      }
      case "send_reminder":
        return { ...(await sendReminder(businessId, proposal.params.invoiceId)) };
    }
  }

  return {
    async approve(businessId, actionId) {
      const at = now();
      const claimed = await store.decide(businessId, actionId, "APPROVED", at);
      if (!claimed) return refuse(businessId, actionId, at);

      const outcome = await carryOut(claimed);
      const finishedAt = now();
      await store.complete(businessId, actionId, outcome, finishedAt);
      return toActionView(
        {
          ...claimed,
          status: AgentActionStatus[outcome.status],
          completedAt: finishedAt,
          result: outcome.status === "EXECUTED" ? outcome.result : null,
          failureReason: outcome.status === "FAILED" ? outcome.failureReason : null,
        },
        finishedAt,
      );
    },

    async decline(businessId, actionId) {
      const at = now();
      const declined = await store.decide(businessId, actionId, "DECLINED", at);
      if (!declined) return refuse(businessId, actionId, at);
      return toActionView(declined, at);
    },
  };
}

/** The action as the owner sees it at `at`: a pending action past its expiry reads as expired. */
export function toActionView(action: StoredAction, at: Date): ActionView {
  const pending = action.status === AgentActionStatus.PENDING;
  return {
    id: action.id,
    kind: action.kind,
    summary: action.summary,
    state: pending && action.expiresAt <= at ? "expired" : (action.status.toLowerCase() as ActionState),
    expiresAt: action.expiresAt.toISOString(),
    result: action.result ?? null,
    failureReason: action.failureReason,
  };
}
