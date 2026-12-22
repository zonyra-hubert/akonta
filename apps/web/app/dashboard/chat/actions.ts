"use server";

import { revalidatePath } from "next/cache";
import { getApiClient } from "@/lib/api/client";
import { ROUTES } from "@/lib/auth/routes";
import { requireBusinessUser } from "@/lib/auth/session";
import { decideAgentAction, type Decision, type DecisionOutcome } from "@/lib/chat/action-decisions";

/**
 * Approves or declines a change the assistant proposed in chat. The API checks that the action
 * belongs to the user's business and carries it out at most once, so a second tap is harmless.
 */
export async function decideAgentActionAction(actionId: string, decision: Decision): Promise<DecisionOutcome> {
  // Server actions are public endpoints, so each one checks the session itself.
  const user = await requireBusinessUser();
  if (typeof actionId !== "string" || (decision !== "approve" && decision !== "decline")) {
    return { status: "error", message: "That did not go through. Refresh the page and try again." };
  }
  const outcome = await decideAgentAction(getApiClient().forUser(user.id), actionId, decision);
  // A new invoice should show up on the invoices page straight away.
  if (outcome.status === "done" && outcome.invoiceId) revalidatePath(ROUTES.invoices);
  return outcome;
}
