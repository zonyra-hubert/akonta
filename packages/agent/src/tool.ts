import type { z } from "zod";
import type { ActionProposals } from "./actions.js";
import type { AgentDataSource } from "./data-source.js";

/** What every tool run is given besides its input. Built by the server, never by the agent. */
export interface ToolContext {
  /** The business the conversation is about; from the session, so the agent cannot change it. */
  readonly businessId: string;
  /** The moment "today" and "this week" are worked out from, fixed for the whole run. */
  readonly now: Date;
  readonly data: AgentDataSource;
  /**
   * Where write tools leave changes for the owner to approve. Without it, write tools refuse:
   * a caller that never shows approval cards must not be able to collect proposals.
   */
  readonly proposals?: ActionProposals;
}

/**
 * A tool the agent can call. The input schema both validates the agent's arguments and becomes
 * the JSON Schema the model is shown; the output schema checks what the tool hands back before
 * the model sees it.
 */
export interface AgentTool<Input extends z.ZodType = z.ZodType, Output extends z.ZodType = z.ZodType> {
  /** snake_case, as the model calls it. */
  readonly name: string;
  /** Tells the model when to use the tool and what it returns. Part of the prompt. */
  readonly description: string;
  readonly input: Input;
  readonly output: Output;
  /** Runs with input that already passed `input`. Must not write anything. */
  run(input: z.output<Input>, context: ToolContext): Promise<z.input<Output>>;
}

/** Names the Claude API accepts for tools. */
const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;

/**
 * Declares a tool, keeping its input and output types tied to its schemas.
 *
 * @throws TypeError if the name is not snake_case of at most 64 characters, or the description
 *   is blank. Both are programming errors, caught the moment the module loads.
 */
export function defineTool<Input extends z.ZodType, Output extends z.ZodType>(
  tool: AgentTool<Input, Output>,
): AgentTool<Input, Output> {
  if (!TOOL_NAME.test(tool.name)) {
    throw new TypeError(`Tool name "${tool.name}" must be snake_case, start with a letter and be at most 64 characters`);
  }
  if (tool.description.trim() === "") {
    throw new TypeError(`Tool "${tool.name}" needs a description: it is how the model decides when to call it`);
  }
  return Object.freeze(tool);
}
