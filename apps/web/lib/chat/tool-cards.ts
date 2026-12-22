import { z } from "zod";
import { formatCalendarDate } from "@/lib/dates";

/**
 * Puts a tool call into the owner's words for its card: what the assistant is checking, and once
 * it is done, the headline of what it found. Inputs and outputs are parsed defensively: a shape
 * we do not recognise still gets a sensible generic card, never a crash or raw JSON.
 */

export type ToolCardStatus = "running" | "done" | "failed";

export interface ToolCardView {
  readonly status: ToolCardStatus;
  /** What the assistant is doing or did, e.g. "Checked your revenue for this week". */
  readonly title: string;
  /** The headline result, or why it failed; null while running. */
  readonly detail: string | null;
}

/** The parts of an AI SDK dynamic tool part a card needs. */
export interface ToolCallState {
  readonly toolName: string;
  readonly state: string;
  readonly input?: unknown;
  readonly output?: unknown;
  /** For a failed call, the tool's error code. */
  readonly errorText?: string;
}

const PERIOD_WORDS: Readonly<Record<string, string>> = {
  today: "today",
  yesterday: "yesterday",
  this_week: "this week",
  last_week: "last week",
  this_month: "this month",
  last_month: "last month",
  this_year: "this year",
  last_7_days: "over the last 7 days",
  last_30_days: "over the last 30 days",
};

const FAILURES: Readonly<Record<string, string>> = {
  TOOL_TIMEOUT: "Your books took too long to answer.",
  INVALID_INPUT: "The assistant asked in a way your books did not understand.",
  INVALID_OUTPUT: "Your books gave an answer that did not add up, so it was not used.",
  UNKNOWN_TOOL: "The assistant tried something it cannot do.",
  ACTION_NOT_POSSIBLE: "This could not be prepared. Akonta explains why below.",
};
const GENERIC_FAILURE = "This could not be checked.";

const moneySchema = z.object({ formatted: z.string() });
const periodInput = z.object({ period: z.string().optional(), from: z.string().optional(), to: z.string().optional() });

const revenueOutput = z.object({ first_day: z.string(), last_day: z.string(), revenue: moneySchema });
const invoicesInput = z.object({ customer: z.string().optional(), overdue_only: z.boolean().optional() });
const invoicesOutput = z.object({ total_count: z.number().int(), total_due: moneySchema });
const paymentsInput = periodInput.extend({ reference: z.string().optional(), payer: z.string().optional() });
const paymentsOutput = z.object({ payments: z.array(z.unknown()), total_count: z.number().int() });
const createInvoiceInput = z.object({ customer: z.string() });
const sendReminderInput = z.object({ invoice_number: z.string() });

/** What a write tool returns once it has stored a change for the owner to approve. */
const proposalOutput = z.object({
  status: z.literal("awaiting_approval"),
  action_id: z.string().min(1),
  summary: z.string().min(1),
  expires_at: z.iso.datetime(),
});

/** A change waiting for the owner, as its approval card shows it. */
export interface PendingProposal {
  readonly actionId: string;
  readonly summary: string;
  readonly expiresAt: Date;
}

interface ToolWording {
  /** The card's title while running and once finished. */
  title(input: unknown, finished: boolean): string;
  /** The headline of a successful output, or null if it is not the shape we expect. */
  summary(output: unknown): string | null;
}

const TOOLS: Readonly<Record<string, ToolWording>> = {
  get_revenue: {
    title: (input, finished) => `${finished ? "Checked" : "Checking"} your revenue ${periodWords(input) ?? ""}`.trim(),
    summary(output) {
      const parsed = revenueOutput.safeParse(output);
      if (!parsed.success) return null;
      const { first_day, last_day, revenue } = parsed.data;
      return `${revenue.formatted} · ${dayRange(first_day, last_day)}`;
    },
  },
  list_unpaid_invoices: {
    title(input, finished) {
      const parsed = invoicesInput.safeParse(input);
      const which = parsed.success && parsed.data.overdue_only ? "overdue invoices" : "unpaid invoices";
      const whose = parsed.success && parsed.data.customer ? ` for “${parsed.data.customer}”` : "";
      return `${finished ? "Looked up" : "Looking up"} ${which}${whose}`;
    },
    summary(output) {
      const parsed = invoicesOutput.safeParse(output);
      if (!parsed.success) return null;
      const { total_count, total_due } = parsed.data;
      if (total_count === 0) return "Nothing is owed";
      return `${count(total_count, "invoice")} · ${total_due.formatted} still owed`;
    },
  },
  find_payment: {
    title(input, finished) {
      const parsed = paymentsInput.safeParse(input);
      const verb = finished ? "Searched" : "Searching";
      if (!parsed.success) return `${verb} your payments`;
      const { reference, payer } = parsed.data;
      if (reference) return `${verb} for payment ${reference}`;
      const from = payer ? ` from “${payer}”` : "";
      const when = periodWords(parsed.data);
      return `${verb} your payments${from}${when ? ` ${when}` : ""}`;
    },
    summary(output) {
      const parsed = paymentsOutput.safeParse(output);
      if (!parsed.success) return null;
      const { total_count } = parsed.data;
      return total_count === 0 ? "No matching payments" : `Found ${count(total_count, "payment")}`;
    },
  },
};

const PROPOSAL_TOOLS: Readonly<Record<string, ToolWording>> = {
  create_invoice: {
    title(input, finished) {
      const parsed = createInvoiceInput.safeParse(input);
      const who = parsed.success ? ` for “${parsed.data.customer}”` : "";
      return `${finished ? "Prepared" : "Preparing"} an invoice${who}`;
    },
    summary: (output) => proposalFrom(output)?.summary ?? null,
  },
  send_reminder: {
    title(input, finished) {
      const parsed = sendReminderInput.safeParse(input);
      const which = parsed.success ? ` about ${parsed.data.invoice_number}` : "";
      return `${finished ? "Prepared" : "Preparing"} a reminder${which}`;
    },
    summary: (output) => proposalFrom(output)?.summary ?? null,
  },
};

const GENERIC_TOOL: ToolWording = {
  title: (_input, finished) => (finished ? "Checked your books" : "Checking your books"),
  summary: () => null,
};

/** The card for one tool call, in any state useChat reports. */
export function describeToolCall(call: ToolCallState): ToolCardView {
  const wording = TOOLS[call.toolName] ?? PROPOSAL_TOOLS[call.toolName] ?? GENERIC_TOOL;
  if (call.state === "output-error") {
    return {
      status: "failed",
      title: wording.title(call.input, true),
      detail: FAILURES[call.errorText ?? ""] ?? GENERIC_FAILURE,
    };
  }
  if (call.state === "output-available") {
    return { status: "done", title: wording.title(call.input, true), detail: wording.summary(call.output) };
  }
  return { status: "running", title: `${wording.title(call.input, false)}…`, detail: null };
}

/**
 * The change a finished write tool call is waiting on the owner for, or null for any other call,
 * one still running, or an output that is not a proposal we recognise.
 */
export function pendingProposal(call: ToolCallState): PendingProposal | null {
  if (call.state !== "output-available" || !(call.toolName in PROPOSAL_TOOLS)) return null;
  return proposalFrom(call.output);
}

function proposalFrom(output: unknown): PendingProposal | null {
  const parsed = proposalOutput.safeParse(output);
  if (!parsed.success) return null;
  const { action_id, summary, expires_at } = parsed.data;
  return { actionId: action_id, summary, expiresAt: new Date(expires_at) };
}

/** "this week", "on 3 Dec 2026", "from 1 Dec 2026 to 5 Dec 2026", or null without a period. */
function periodWords(input: unknown): string | null {
  const parsed = periodInput.safeParse(input);
  if (!parsed.success || !parsed.data.period) return null;
  const { period, from, to } = parsed.data;
  if (period !== "custom") return PERIOD_WORDS[period] ?? null;
  if (!from || !isCalendarDate(from)) return null;
  if (!to || to === from) return to ? `on ${formatCalendarDate(from)}` : `since ${formatCalendarDate(from)}`;
  return isCalendarDate(to) ? `from ${formatCalendarDate(from)} to ${formatCalendarDate(to)}` : null;
}

function dayRange(first: string, last: string): string {
  if (!isCalendarDate(first) || !isCalendarDate(last)) return `${first} to ${last}`;
  return first === last ? formatCalendarDate(first) : `${formatCalendarDate(first)} to ${formatCalendarDate(last)}`;
}

function isCalendarDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}
