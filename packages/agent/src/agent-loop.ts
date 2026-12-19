import { resolveAgentLimits, type AgentLimits } from "./limits.js";
import {
  isTextBlock,
  isToolUseBlock,
  type ConversationMessage,
  type ModelClient,
  type ModelResponse,
  type ModelStopReason,
  type ModelUsage,
  type TextBlock,
  type ToolResultBlock,
  type ToolUseBlock,
} from "./model.js";
import type { ToolContext } from "./tool.js";
import type { ToolResult, Toolbox } from "./toolbox.js";

export interface RunAgentInput {
  readonly model: ModelClient;
  readonly toolbox: Toolbox;
  /** Built by the server: the business comes from the session, never from the conversation. */
  readonly context: ToolContext;
  readonly system: string;
  /** The conversation so far. Must end with the owner's question. */
  readonly messages: readonly ConversationMessage[];
  readonly limits?: Partial<AgentLimits>;
  /** Aborted when the caller stops waiting; cancels the model call in flight. */
  readonly signal?: AbortSignal;
}

/**
 * How the run ended.
 * - `answered`: the model finished its reply.
 * - `max_steps`: it still wanted tools when it ran out of model calls.
 * - `max_tokens`: the reply was cut off at the output token cap.
 * - `refused`: the model declined to answer.
 */
export type AgentStopReason = "answered" | "max_steps" | "max_tokens" | "refused";

/** One tool the model called, kept for the response and for checking the answer against. */
export interface AgentToolCall {
  readonly id: string;
  readonly name: string;
  readonly input: unknown;
  readonly result: ToolResult;
  readonly durationMs: number;
}

export interface AgentRunResult {
  /** The model's final text; may be empty when the run did not end with `answered`. */
  readonly answer: string;
  readonly stopReason: AgentStopReason;
  /** Model calls made. */
  readonly steps: number;
  readonly toolCalls: readonly AgentToolCall[];
  /** Tokens across every model call in the run. */
  readonly usage: ModelUsage;
  /** The whole exchange, input included: what the model saw and said, in order. */
  readonly transcript: readonly ConversationMessage[];
}

/**
 * The agent loop: ask the model, run whatever tools it asks for, hand the results back, and
 * repeat until it answers or runs out of steps.
 *
 * Tool failures never end the run; they go back to the model as error results so it can retry or
 * explain. Model failures (an outage, a bad key) are thrown for the caller to map.
 *
 * @throws TypeError if the conversation is empty or does not end with the owner's turn.
 */
export async function runAgent(input: RunAgentInput): Promise<AgentRunResult> {
  assertEndsWithUser(input.messages);
  const limits = resolveAgentLimits(input.limits);
  const signal = input.signal ?? new AbortController().signal;
  const transcript: ConversationMessage[] = [...input.messages];
  const toolCalls: AgentToolCall[] = [];
  const usage = { inputTokens: 0, outputTokens: 0 };
  let lastReply: readonly (TextBlock | ToolUseBlock)[] = [];

  for (let step = 1; step <= limits.maxSteps; step++) {
    const response = await input.model.createMessage(
      { system: input.system, messages: transcript, tools: input.toolbox.definitions, maxTokens: limits.maxTokens },
      { signal },
    );
    addUsage(usage, response.usage);

    const content = replyBlocks(response);
    lastReply = content;
    transcript.push({ role: "assistant", content });
    const toolUses = content.filter(isToolUseBlock);

    if (response.stopReason !== "tool_use" || toolUses.length === 0) {
      return finish(content, finalStopReason(response.stopReason), step);
    }

    const calls = await Promise.all(toolUses.map((toolUse) => callTool(input, toolUse)));
    toolCalls.push(...calls);
    transcript.push({ role: "user", content: calls.map(toToolResultBlock) });
  }

  // Out of steps: whatever the model last wrote alongside its tool calls is all there is.
  return finish(lastReply, "max_steps", limits.maxSteps);

  function finish(content: readonly { type: string }[], stopReason: AgentStopReason, steps: number): AgentRunResult {
    return { answer: textOf(content), stopReason, steps, toolCalls, usage, transcript };
  }
}

async function callTool(input: RunAgentInput, toolUse: ToolUseBlock): Promise<AgentToolCall> {
  const started = Date.now();
  const result = await input.toolbox.run(toolUse.name, toolUse.input, input.context);
  return { id: toolUse.id, name: toolUse.name, input: toolUse.input, result, durationMs: Date.now() - started };
}

/** The tool result block for a call: the validated output, or the error, as JSON text. */
export function toToolResultBlock({ id, result }: AgentToolCall): ToolResultBlock {
  return result.ok
    ? { type: "tool_result", tool_use_id: id, content: JSON.stringify(result.output) }
    : { type: "tool_result", tool_use_id: id, content: JSON.stringify({ error: result.error }), is_error: true };
}

/** Keeps the blocks the loop understands, so the transcript can be sent back as-is. */
function replyBlocks(response: ModelResponse): (TextBlock | ToolUseBlock)[] {
  return response.content.filter((block): block is TextBlock | ToolUseBlock => isTextBlock(block) || isToolUseBlock(block));
}

function finalStopReason(reason: ModelStopReason | null): AgentStopReason {
  if (reason === "max_tokens") return "max_tokens";
  if (reason === "refusal") return "refused";
  return "answered";
}

function textOf(content: readonly { type: string }[]): string {
  return content
    .filter(isTextBlock)
    .map((block) => block.text)
    .join("\n\n")
    .trim();
}

function addUsage(total: { inputTokens: number; outputTokens: number }, usage: ModelUsage): void {
  total.inputTokens += usage.inputTokens;
  total.outputTokens += usage.outputTokens;
}

function assertEndsWithUser(messages: readonly ConversationMessage[]): void {
  if (messages.at(-1)?.role !== "user") {
    throw new TypeError("The conversation must end with the owner's message");
  }
}
