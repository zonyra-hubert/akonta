"use client";

import { createContext, useContext } from "react";
import type { Decision, DecisionOutcome } from "@/lib/chat/action-decisions";

/** Sends the owner's decision on a proposal and reports how it came out. */
export type DecideAction = (actionId: string, decision: Decision) => Promise<DecisionOutcome>;

const NOT_AVAILABLE: DecideAction = async () => ({
  status: "error",
  message: "Approving is not available here. Open the Ask page to approve this.",
});

const DecideActionContext = createContext<DecideAction>(NOT_AVAILABLE);

/**
 * Supplies how approval cards send decisions. The chat provides the server action; anything that
 * renders messages without it (a test, a transcript) gets cards that say so instead of failing.
 */
export const DecideActionProvider = DecideActionContext.Provider;

export function useDecideAction(): DecideAction {
  return useContext(DecideActionContext);
}
