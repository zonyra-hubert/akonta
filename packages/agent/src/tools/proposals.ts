import { z } from "zod";
import type { ActionProposal, ActionProposals } from "../actions.js";
import { ActionNotPossibleError } from "../errors.js";
import type { ToolContext } from "../tool.js";

/**
 * What the model is told after a write tool stores a proposal. Repeated in every result so the
 * model cannot mistake "prepared" for "done".
 */
export const AWAITING_APPROVAL_NOTE =
  "Nothing has changed yet. The owner sees an Approve button for this in the chat and must press it. Tell them it is ready for them to approve; do not say it was done.";

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** The fields every write tool's output starts with. */
export const proposalOutputFields = {
  status: z.literal("awaiting_approval"),
  /** How the owner's approval refers to it; the chat draws the Approve button from this. */
  action_id: z.string().min(1),
  /** One line describing the change, exactly as the approval card shows it. */
  summary: z.string().min(1),
  /** After this the owner can no longer approve it, only ask again. */
  expires_at: z.string().regex(ISO_INSTANT),
  note: z.literal(AWAITING_APPROVAL_NOTE),
};

/** The store a write tool proposes to, or a refusal the model can explain. */
export function requireProposals(toolName: string, { proposals }: ToolContext): ActionProposals {
  if (!proposals) {
    throw new ActionNotPossibleError(
      toolName,
      "Changes cannot be made from here. Tell the owner they can do this from their dashboard instead.",
    );
  }
  return proposals;
}

/** Stores the proposal and returns the output fields that describe it. */
export async function propose(toolName: string, proposal: ActionProposal, context: ToolContext) {
  const { id, expiresAt } = await requireProposals(toolName, context).propose(context.businessId, proposal, context.now);
  return {
    status: "awaiting_approval",
    action_id: id,
    summary: proposal.summary,
    expires_at: expiresAt.toISOString(),
    note: AWAITING_APPROVAL_NOTE,
  } as const;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** "2026-12-31" as the owner reads it: "31 Dec 2026". */
export function formatDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return `${date} ${MONTHS[(month ?? 1) - 1]} ${year}`;
}
