import { MAX_LINE_PESEWAS } from "@akonta/ledger";
import { z } from "zod";
import { calendarDateSchema } from "./periods.js";

/**
 * Changes the agent may propose but never makes. A write tool checks what the owner asked for,
 * resolves names to ids, and hands an {@link ActionProposal} to {@link ActionProposals}; nothing
 * changes until the owner approves it, outside the agent, through a separate endpoint.
 */

/** Every kind of change the agent can propose. */
export const ACTION_KINDS = ["create_invoice", "send_reminder"] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

/** The smallest amount Paystack will collect, so the smallest invoice worth proposing: GHS 0.10. */
export const MIN_INVOICE_PESEWAS = 10;
/** Longest invoice description, matching what the invoice form and API accept. */
export const MAX_INVOICE_DESCRIPTION = 200;

/**
 * What carrying out `create_invoice` needs: ids and pesewas, never a name to look up again, so
 * what the owner approves is exactly what happens.
 */
export const createInvoiceParamsSchema = z
  .object({
    customerId: z.string().min(1).max(50),
    amountPesewas: z.number().int().min(MIN_INVOICE_PESEWAS).max(MAX_LINE_PESEWAS),
    description: z.string().trim().min(1).max(MAX_INVOICE_DESCRIPTION).nullable(),
    /** A calendar date in Ghana, "2026-12-31"; null for no due date. */
    dueDate: calendarDateSchema.nullable(),
  })
  .strict();

/** What carrying out `send_reminder` needs: the invoice, by id. */
export const sendReminderParamsSchema = z.object({ invoiceId: z.string().min(1).max(50) }).strict();

export type CreateInvoiceParams = z.output<typeof createInvoiceParamsSchema>;
export type SendReminderParams = z.output<typeof sendReminderParamsSchema>;

/** Longest summary shown on an approval card. */
export const MAX_ACTION_SUMMARY = 300;

/** A change for the owner to approve, with the one line that describes it to them. */
export type ActionProposal =
  | { readonly kind: "create_invoice"; readonly params: CreateInvoiceParams; readonly summary: string }
  | { readonly kind: "send_reminder"; readonly params: SendReminderParams; readonly summary: string };

/** A proposal as stored: how the owner's approval refers to it, and when it stops counting. */
export interface ProposedAction {
  readonly id: string;
  readonly expiresAt: Date;
}

/**
 * Where write tools leave their proposals. Implemented by the API over its `agent_actions` table.
 * It stores a request for the owner to decide on and touches nothing else: not the books, not
 * invoices, not customers.
 */
export interface ActionProposals {
  /**
   * Stores a proposal for the business, waiting for the owner's approval.
   *
   * @param now the run's pinned moment, which the expiry is counted from.
   */
  propose(businessId: string, proposal: ActionProposal, now: Date): Promise<ProposedAction>;
}

const proposalSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("create_invoice"), params: createInvoiceParamsSchema, summary: z.string() }),
  z.object({ kind: z.literal("send_reminder"), params: sendReminderParamsSchema, summary: z.string() }),
]);

/**
 * Checks a proposal before it is stored or carried out: params of the right shape for its kind,
 * and a summary the owner can read. Used on both sides of the approval, because stored JSON is
 * only as trustworthy as the last code that wrote it.
 *
 * @throws ZodError if anything is off.
 */
export function parseActionProposal(value: unknown): ActionProposal {
  const proposal = proposalSchema.parse(value);
  const summary = proposal.summary.replace(/\s+/g, " ").trim();
  if (summary === "" || summary.length > MAX_ACTION_SUMMARY) {
    throw new z.ZodError([
      { code: "custom", path: ["summary"], message: `must be 1-${MAX_ACTION_SUMMARY} characters`, input: proposal.summary },
    ]);
  }
  return { ...proposal, summary };
}
