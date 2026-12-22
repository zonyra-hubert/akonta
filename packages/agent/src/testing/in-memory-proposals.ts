import type { ActionProposal, ActionProposals, ProposedAction } from "../actions.js";

/** How long proposals in tests stay open: the API's own default. */
export const TEST_PROPOSAL_TTL_MS = 15 * 60 * 1000;

/** Keeps every proposal in an array, for tests to inspect. */
export class InMemoryActionProposals implements ActionProposals {
  readonly proposed: (ActionProposal & { readonly id: string; readonly businessId: string; readonly expiresAt: Date })[] = [];

  async propose(businessId: string, proposal: ActionProposal, now: Date): Promise<ProposedAction> {
    const stored = {
      ...proposal,
      id: `act_${this.proposed.length + 1}`,
      businessId,
      expiresAt: new Date(now.getTime() + TEST_PROPOSAL_TTL_MS),
    };
    this.proposed.push(stored);
    return { id: stored.id, expiresAt: stored.expiresAt };
  }
}
