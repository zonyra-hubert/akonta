import type { ActionKind, ActionProposal } from "@akonta/agent";
import { AgentActionKind, AgentActionStatus, type Prisma, type PrismaClient } from "@akonta/db";

/** An agent action as stored. `params` and `result` are JSON, checked again by whoever reads them. */
export interface StoredAction {
  readonly id: string;
  readonly businessId: string;
  readonly kind: ActionKind;
  readonly params: unknown;
  readonly summary: string;
  readonly status: AgentActionStatus;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  readonly decidedAt: Date | null;
  readonly completedAt: Date | null;
  readonly result: unknown;
  readonly failureReason: string | null;
}

/** How carrying out an approved action ended. */
export type ActionOutcome =
  | { readonly status: "EXECUTED"; readonly result: Prisma.InputJsonObject }
  | { readonly status: "FAILED"; readonly failureReason: string };

/** The owner's decision on a pending action. */
export type ActionDecision = "APPROVED" | "DECLINED";

/** Persistence for agent actions. A port, so the service can be tested without Postgres. */
export interface ActionStore {
  /** Stores a PENDING action that can be approved until `expiresAt`. */
  create(businessId: string, proposal: ActionProposal, expiresAt: Date): Promise<StoredAction>;
  /** The business's action with this id, or null (also for another business's). */
  find(businessId: string, id: string): Promise<StoredAction | null>;
  /**
   * Moves a PENDING action to the decision in one conditional write, and resolves it only if this
   * call made the move. Approval also needs the action unexpired at `at`; declining does not.
   * However many calls race, exactly one wins; the rest resolve null.
   */
  decide(businessId: string, id: string, decision: ActionDecision, at: Date): Promise<StoredAction | null>;
  /** Records how an APPROVED action ended. Does nothing to an action in any other status. */
  complete(businessId: string, id: string, outcome: ActionOutcome, at: Date): Promise<void>;
}

const KIND_TO_DB: Readonly<Record<ActionKind, AgentActionKind>> = {
  create_invoice: AgentActionKind.CREATE_INVOICE,
  send_reminder: AgentActionKind.SEND_REMINDER,
};

const KIND_FROM_DB = Object.fromEntries(Object.entries(KIND_TO_DB).map(([kind, db]) => [db, kind])) as Readonly<
  Record<AgentActionKind, ActionKind>
>;

const columns = {
  id: true,
  businessId: true,
  kind: true,
  params: true,
  summary: true,
  status: true,
  expiresAt: true,
  createdAt: true,
  decidedAt: true,
  completedAt: true,
  result: true,
  failureReason: true,
} as const satisfies Prisma.AgentActionSelect;

type ActionRow = Prisma.AgentActionGetPayload<{ select: typeof columns }>;

function toStoredAction({ kind, ...row }: ActionRow): StoredAction {
  return { ...row, kind: KIND_FROM_DB[kind] };
}

export class PrismaActionStore implements ActionStore {
  constructor(private readonly db: PrismaClient) {}

  async create(businessId: string, { kind, params, summary }: ActionProposal, expiresAt: Date): Promise<StoredAction> {
    const row = await this.db.agentAction.create({
      data: { businessId, kind: KIND_TO_DB[kind], params: { ...params }, summary, expiresAt },
      select: columns,
    });
    return toStoredAction(row);
  }

  async find(businessId: string, id: string): Promise<StoredAction | null> {
    const row = await this.db.agentAction.findFirst({ where: { id, businessId }, select: columns });
    return row && toStoredAction(row);
  }

  async decide(businessId: string, id: string, decision: ActionDecision, at: Date): Promise<StoredAction | null> {
    // A single UPDATE ... WHERE status = 'PENDING': Postgres lets only one of several racing
    // approvals match, so an action can never be carried out twice.
    const { count } = await this.db.agentAction.updateMany({
      where: {
        id,
        businessId,
        status: AgentActionStatus.PENDING,
        ...(decision === "APPROVED" && { expiresAt: { gt: at } }),
      },
      data: { status: AgentActionStatus[decision], decidedAt: at },
    });
    return count === 1 ? this.find(businessId, id) : null;
  }

  async complete(businessId: string, id: string, outcome: ActionOutcome, at: Date): Promise<void> {
    await this.db.agentAction.updateMany({
      where: { id, businessId, status: AgentActionStatus.APPROVED },
      data:
        outcome.status === "EXECUTED"
          ? { status: AgentActionStatus.EXECUTED, result: outcome.result, completedAt: at }
          : { status: AgentActionStatus.FAILED, failureReason: outcome.failureReason, completedAt: at },
    });
  }
}

/** Array-backed store for unit tests, with the same rules as the Prisma one. */
export class InMemoryActionStore implements ActionStore {
  readonly rows: StoredAction[] = [];

  async create(businessId: string, { kind, params, summary }: ActionProposal, expiresAt: Date): Promise<StoredAction> {
    const row: StoredAction = {
      id: `act_${this.rows.length + 1}`,
      businessId,
      kind,
      params: structuredClone(params),
      summary,
      status: AgentActionStatus.PENDING,
      expiresAt,
      createdAt: new Date(),
      decidedAt: null,
      completedAt: null,
      result: null,
      failureReason: null,
    };
    this.rows.push(row);
    return row;
  }

  async find(businessId: string, id: string): Promise<StoredAction | null> {
    return this.rowAt(businessId, id);
  }

  async decide(businessId: string, id: string, decision: ActionDecision, at: Date): Promise<StoredAction | null> {
    // Checked and changed with no await in between, so racing calls cannot both see PENDING.
    const row = this.rowAt(businessId, id);
    if (row?.status !== AgentActionStatus.PENDING) return null;
    if (decision === "APPROVED" && row.expiresAt <= at) return null;
    return this.replace(row, { status: AgentActionStatus[decision], decidedAt: at });
  }

  async complete(businessId: string, id: string, outcome: ActionOutcome, at: Date): Promise<void> {
    const row = this.rowAt(businessId, id);
    if (row?.status !== AgentActionStatus.APPROVED) return;
    this.replace(row, {
      status: AgentActionStatus[outcome.status],
      completedAt: at,
      ...(outcome.status === "EXECUTED" ? { result: outcome.result } : { failureReason: outcome.failureReason }),
    });
  }

  private rowAt(businessId: string, id: string): StoredAction | null {
    return this.rows.find((row) => row.id === id && row.businessId === businessId) ?? null;
  }

  private replace(row: StoredAction, changes: Partial<StoredAction>): StoredAction {
    const updated = { ...row, ...changes };
    this.rows[this.rows.indexOf(row)] = updated;
    return updated;
  }
}
