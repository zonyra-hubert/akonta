import type {
  ActionProposal,
  ActionProposals,
  AgentDataSource,
  ModelClient,
  ModelRequest,
  ModelResponse,
  ProposedAction,
} from "@akonta/agent";

/** One scripted model reply, or a function of the request for failures and slow replies. */
export type FakeTurn = ModelResponse | ((request: ModelRequest, signal: AbortSignal) => Promise<ModelResponse>);

/** A ModelClient that plays back replies in order and keeps a copy of every request. */
export class FakeModel implements ModelClient {
  readonly requests: ModelRequest[] = [];
  private readonly turns: FakeTurn[];

  constructor(turns: readonly FakeTurn[] = []) {
    this.turns = [...turns];
  }

  async createMessage(request: ModelRequest, { signal }: { signal: AbortSignal }): Promise<ModelResponse> {
    this.requests.push({ ...request, messages: [...request.messages] });
    const turn = this.turns.shift();
    if (!turn) throw new Error("FakeModel has no more replies");
    return typeof turn === "function" ? turn(request, signal) : turn;
  }
}

const USAGE = { inputTokens: 50, outputTokens: 10 };

export function reply(text: string, stopReason = "end_turn"): ModelResponse {
  return { content: [{ type: "text", text }], stopReason, usage: USAGE };
}

export function toolCall(id: string, name: string, input: unknown): ModelResponse {
  return { content: [{ type: "tool_use", id, name, input }], stopReason: "tool_use", usage: USAGE };
}

/** Books where every business made GHS 330.00 and nobody owes anything. Records who was asked. */
export function fakeAgentData() {
  const businessesAsked: string[] = [];
  const data: AgentDataSource = {
    async revenue(businessId) {
      businessesAsked.push(businessId);
      return 33_000;
    },
    async listUnpaidInvoices(businessId) {
      businessesAsked.push(businessId);
      return { invoices: [], totalCount: 0, totalDuePesewas: 0 };
    },
    async findPayments(businessId) {
      businessesAsked.push(businessId);
      return { payments: [], totalCount: 0 };
    },
    async findCustomers(businessId) {
      businessesAsked.push(businessId);
      return { customers: [], totalCount: 0 };
    },
    async findInvoice(businessId) {
      businessesAsked.push(businessId);
      return null;
    },
  };
  return { data, businessesAsked };
}

/** Keeps every proposal the agent makes, for tests to inspect. */
export class InMemoryActionProposals implements ActionProposals {
  readonly proposed: (ActionProposal & { readonly businessId: string })[] = [];

  async propose(businessId: string, proposal: ActionProposal, now: Date): Promise<ProposedAction> {
    this.proposed.push({ ...proposal, businessId });
    return { id: `act_${this.proposed.length}`, expiresAt: new Date(now.getTime() + 15 * 60 * 1000) };
  }
}
