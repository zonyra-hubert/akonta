/**
 * Errors raised while running a tool. Each has a stable `code`, which is what the agent sees in
 * place of a result, so it can correct its input or explain the problem instead of guessing.
 */

export type ToolErrorCode =
  | "UNKNOWN_TOOL"
  | "INVALID_INPUT"
  | "INVALID_OUTPUT"
  | "TOOL_FAILED"
  | "TOOL_TIMEOUT"
  | "ACTION_NOT_POSSIBLE";

/** One problem with a tool's input or output, pointing at the field. */
export interface ToolIssue {
  /** Dotted path, e.g. "from"; empty for the whole object. */
  readonly path: string;
  readonly message: string;
}

/** Base class for every error a tool run reports on purpose. */
export abstract class ToolError extends Error {
  abstract readonly code: ToolErrorCode;

  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** The agent asked for a tool that does not exist. */
export class UnknownToolError extends ToolError {
  readonly code = "UNKNOWN_TOOL";

  constructor(readonly toolName: string) {
    super(`There is no tool called "${toolName}"`);
  }
}

/** The agent's arguments did not match the tool's input schema, or made no sense together. */
export class InvalidToolInputError extends ToolError {
  readonly code = "INVALID_INPUT";

  constructor(
    readonly toolName: string,
    readonly issues: readonly ToolIssue[],
  ) {
    super(`Invalid input for ${toolName}: ${issues.map(formatIssue).join("; ")}`);
  }
}

/**
 * A tool produced something its own output schema rejects. Always a bug in the tool, never the
 * agent's fault, and the output is withheld so the agent never repeats a wrong number.
 */
export class InvalidToolOutputError extends ToolError {
  readonly code = "INVALID_OUTPUT";

  constructor(
    readonly toolName: string,
    readonly issues: readonly ToolIssue[],
  ) {
    super(`${toolName} returned malformed output: ${issues.map(formatIssue).join("; ")}`);
  }
}

/**
 * A write tool understood the request but cannot propose it as asked: no such customer, a name
 * that fits several, an invoice that is already paid. The message says what to tell or ask the
 * owner, so the model passes it on instead of guessing.
 */
export class ActionNotPossibleError extends ToolError {
  readonly code = "ACTION_NOT_POSSIBLE";

  constructor(
    readonly toolName: string,
    message: string,
  ) {
    super(message);
  }
}

export function isToolError(error: unknown): error is ToolError {
  return error instanceof ToolError;
}

function formatIssue({ path, message }: ToolIssue): string {
  return path ? `${path}: ${message}` : message;
}
