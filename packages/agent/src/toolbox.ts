import { isLedgerError } from "@akonta/ledger";
import type { z } from "zod";
import {
  ActionNotPossibleError,
  InvalidToolInputError,
  InvalidToolOutputError,
  UnknownToolError,
  type ToolErrorCode,
  type ToolIssue,
} from "./errors.js";
import type { AgentTool, ToolContext } from "./tool.js";
import { toClaudeTools, type ClaudeToolDefinition } from "./tool-definition.js";
import { createInvoice } from "./tools/create-invoice.js";
import { findPayment } from "./tools/find-payment.js";
import { getRevenue } from "./tools/get-revenue.js";
import { listUnpaidInvoices } from "./tools/list-unpaid-invoices.js";
import { sendReminder } from "./tools/send-reminder.js";

/** Tools that only read the books. The default toolbox. */
export const READ_ONLY_TOOLS: readonly AgentTool[] = [getRevenue, listUnpaidInvoices, findPayment];

/**
 * Tools that propose a change for the owner to approve. They write nothing but the proposal, and
 * refuse unless the run's context has somewhere to put it (`ToolContext.proposals`).
 */
export const WRITE_TOOLS: readonly AgentTool[] = [createInvoice, sendReminder];

/** Everything the agent can do, for a chat that shows approval cards. */
export const ALL_TOOLS: readonly AgentTool[] = [...READ_ONLY_TOOLS, ...WRITE_TOOLS];

/**
 * What a tool call came to, ready to hand back to the model as a tool result. A failure is a
 * result too, not an exception: the model reads the code and message and can fix its arguments
 * or tell the owner it could not find out.
 */
export type ToolResult =
  | { readonly ok: true; readonly tool: string; readonly output: unknown }
  | { readonly ok: false; readonly tool: string; readonly error: ToolResultError };

export interface ToolResultError {
  readonly code: ToolErrorCode;
  /** Safe to show the model: never a stack trace, query or database message. */
  readonly message: string;
  readonly issues?: readonly ToolIssue[];
}

export interface ToolboxOptions {
  /**
   * Called with the real error when a tool fails unexpectedly or breaks its own output schema,
   * for logs. The model only ever sees a generic message.
   */
  readonly onError?: (error: unknown, toolName: string) => void;
}

export interface Toolbox {
  /** The tools as the Claude API takes them, in a stable order. */
  readonly definitions: readonly ClaudeToolDefinition[];
  /** Validates the model's arguments, runs the tool and validates its output. Never throws. */
  run(name: string, args: unknown, context: ToolContext): Promise<ToolResult>;
}

/** Messages the model sees when something went wrong on our side. */
const UNAVAILABLE = "The books could not be read just now. Tell the owner you could not check, and do not guess.";

/**
 * Builds the set of tools one agent run may use.
 *
 * @throws TypeError if two tools share a name, which would make calls ambiguous.
 */
export function createToolbox(tools: readonly AgentTool[] = READ_ONLY_TOOLS, options: ToolboxOptions = {}): Toolbox {
  const byName = new Map<string, AgentTool>();
  for (const tool of tools) {
    if (byName.has(tool.name)) throw new TypeError(`Two tools are called "${tool.name}"`);
    byName.set(tool.name, tool);
  }
  const definitions = Object.freeze(toClaudeTools(tools));

  return {
    definitions,
    async run(name, args, context) {
      const tool = byName.get(name);
      if (!tool) return failure(name, new UnknownToolError(name));
      try {
        return { ok: true, tool: name, output: await runValidated(tool, args, context) };
      } catch (error) {
        return handleFailure(name, error, options);
      }
    },
  };
}

async function runValidated(tool: AgentTool, args: unknown, context: ToolContext): Promise<unknown> {
  const input = tool.input.safeParse(args);
  if (!input.success) throw new InvalidToolInputError(tool.name, toIssues(input.error));
  const output = tool.output.safeParse(await tool.run(input.data, context));
  if (!output.success) throw new InvalidToolOutputError(tool.name, toIssues(output.error));
  return output.data;
}

function handleFailure(name: string, error: unknown, { onError }: ToolboxOptions): ToolResult {
  if (error instanceof InvalidToolInputError) return failure(name, error, error.issues);
  // Written for the model to pass on ("No customer matches..."), so it is shown as is.
  if (error instanceof ActionNotPossibleError) {
    return { ok: false, tool: name, error: { code: error.code, message: error.message } };
  }
  // The ledger refusing the arguments (a backwards date range, say) is the model's to fix too.
  if (isLedgerError(error)) {
    return { ok: false, tool: name, error: { code: "INVALID_INPUT", message: error.message } };
  }
  onError?.(error, name);
  const code: ToolErrorCode = error instanceof InvalidToolOutputError ? "INVALID_OUTPUT" : "TOOL_FAILED";
  return { ok: false, tool: name, error: { code, message: UNAVAILABLE } };
}

function failure(name: string, error: UnknownToolError | InvalidToolInputError, issues?: readonly ToolIssue[]): ToolResult {
  return {
    ok: false,
    tool: name,
    error: { code: error.code, message: error.message, ...(issues === undefined ? {} : { issues }) },
  };
}

function toIssues(error: z.ZodError): ToolIssue[] {
  return error.issues.map((issue) => ({ path: issue.path.map(String).join("."), message: issue.message }));
}
