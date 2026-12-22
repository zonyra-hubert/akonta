import { parseActionProposal, type ActionProposals } from "@akonta/agent";
import type { ActionStore } from "./action-store.js";

/** How long the owner has to approve a proposal. Long enough to read it; short enough to be fresh. */
export const DEFAULT_ACTION_TTL_MS = 15 * 60 * 1000;

export interface ActionProposalsOptions {
  readonly store: ActionStore;
  readonly ttlMs?: number;
}

/**
 * The agent's write tools store their proposals through this. Each is validated before it is
 * stored and given an expiry, after which the owner can no longer approve it: a figure or a
 * customer's balance may have changed since the agent looked.
 */
export function createActionProposals({ store, ttlMs = DEFAULT_ACTION_TTL_MS }: ActionProposalsOptions): ActionProposals {
  return {
    async propose(businessId, proposal, now) {
      const { id, expiresAt } = await store.create(businessId, parseActionProposal(proposal), new Date(now.getTime() + ttlMs));
      return { id, expiresAt };
    },
  };
}
