import { checkAnswer } from "./guardrail/check-answer.js";
import { correctionRequest } from "./guardrail/correction.js";
import { collectEvidence } from "./guardrail/evidence.js";
import { resolveAgentLimits, type AgentLimits } from "./limits.js";
import {
  isTextBlock,
  isToolUseBlock,
  type ConversationMessage,
  type ModelClient,
  type ModelRequest,
  type ModelResponse,
  type ModelStopReason,
  type ModelUsage,
  type TextBlock,
  type ToolResultBlock,
  type ToolUseBlock,
} from "./model.js";
import { AgentTimeoutError, startDeadline, withTimeout, type Deadline } from "./timeouts.js";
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
  /**
   * Names the server put in the system prompt, such as the business's own, that the answer may
   * repeat even though they contain digits ("Shop 24").
   */
  readonly names?: readonly string[];
  readonly limits?: Partial<AgentLimits>;
  /** Aborted when the caller stops waiting; cancels the model call in flight. */
  readonly signal?: AbortSignal;
  /**
   * Told about each tool call as it starts and finishes, so a caller can show progress while the
   * run is still going. Called synchronously; a listener that throws is ignored, never the run.
   */
  readonly onEvent?: AgentEventListener;
}

/**
 * Progress from a run that is still going.
 * - `tool_call_started`: the model asked for a tool and it is running now.
 * - `tool_call_finished`: that tool came back, with its result (or error) and how long it took.
 *
 * Every started call is followed by exactly one finished call with the same `id`, unless the run
 * itself ends first (timeout, abort, model failure).
 */
export type AgentEvent =
  | { readonly type: "tool_call_started"; readonly id: string; readonly name: string; readonly input: unknown }
  | { readonly type: "tool_call_finished"; readonly call: AgentToolCall };

export type AgentEventListener = (event: AgentEvent) => void;

/**
 * How the run ended.
 * - `answered`: the model finished its reply.
 * - `max_steps`: it still wanted tools when it ran out of model calls.
 * - `max_tokens`: the reply was cut off at the output token cap.
 * - `refused`: the model declined to answer.
 * - `ungrounded`: it finished, but stated a figure no tool returned, so the answer is withheld.
 */
export type AgentStopReason = "answered" | "max_steps" | "max_tokens" | "refused" | "ungrounded";

/** One tool the model called, kept for the response and for checking the answer against. */
export interface AgentToolCall {
  readonly id: string;
  readonly name: string;
  readonly input: unknown;
  readonly result: ToolResult;
  readonly durationMs: number;
}

export interface AgentRunResult {
  /**
   * The model's final text; may be empty when the run did not end with `answered`, and always is
   * when it ended with `ungrounded`, so a caller cannot show a made-up figure by accident.
   */
  readonly answer: string;
  readonly stopReason: AgentStopReason;
  /** Model calls made. */
  readonly steps: number;
  readonly toolCalls: readonly AgentToolCall[];
  /** With `ungrounded`, the figures no tool returned, as the model wrote them. Otherwise empty. */
  readonly unsupportedFigures: readonly string[];
  /** Times the model was sent back to rewrite an answer that failed the check. */
  readonly corrections: number;
  /** Tokens across every model call in the run. */
  readonly usage: ModelUsage;
  /** The whole exchange, input included: what the model saw and said, in order. */
  readonly transcript: readonly ConversationMessage[];
}

/**
 * The agent loop: ask the model, run whatever tools it asks for, hand the results back, and
 * repeat until it answers or runs out of steps.
 *
 * Tool failures, including a tool that takes longer than `toolTimeoutMs`, never end the run; they
 * go back to the model as error results so it can retry or explain. Model failures (an outage, a
 * bad key) are thrown for the caller to map.
 *
 * A finished answer is returned only if every figure in it came from a tool result of this run
 * (see {@link checkAnswer}). There is no switch to turn that off. The model gets
 * `maxCorrections` chances to rewrite an answer that fails, then it is withheld.
 *
 * @throws TypeError if the conversation is empty or does not end with the owner's turn.
 * @throws AgentTimeoutError if the run or a model call runs out of time; the request in flight is
 *   cancelled.
 * @throws AgentAbortedError if `signal` aborts first.
 */
export async function runAgent(input: RunAgentInput): Promise<AgentRunResult> {
  assertEndsWithUser(input.messages);
  const limits = resolveAgentLimits(input.limits);
  const deadline = startDeadline(limits.timeoutMs, input.signal);
  try {
    return await loop(input, limits, deadline);
  } catch (error) {
    // Once the run is over, its reason is the truth, whichever timer happened to fire first.
    if (deadline.signal.aborted) throw deadline.signal.reason;
    throw error;
  } finally {
    deadline.dispose();
  }
}

async function loop(input: RunAgentInput, limits: AgentLimits, deadline: Deadline): Promise<AgentRunResult> {
  const transcript: ConversationMessage[] = [...input.messages];
  const toolCalls: AgentToolCall[] = [];
  const usage = { inputTokens: 0, outputTokens: 0 };
  let corrections = 0;
  let lastReply: readonly (TextBlock | ToolUseBlock)[] = [];

  for (let step = 1; step <= limits.maxSteps; step++) {
    const request: ModelRequest = {
      system: input.system,
      messages: transcript,
      tools: input.toolbox.definitions,
      maxTokens: limits.maxTokens,
    };
    const response = await withTimeout((signal) => input.model.createMessage(request, { signal }), {
      scope: "model",
      timeoutMs: Math.min(limits.modelTimeoutMs, deadline.remainingMs()),
      parent: deadline.signal,
    });
    addUsage(usage, response.usage);

    const content = replyBlocks(response);
    lastReply = content;
    transcript.push({ role: "assistant", content });
    const toolUses = content.filter(isToolUseBlock);

    if (response.stopReason !== "tool_use" || toolUses.length === 0) {
      const stopReason = finalStopReason(response.stopReason);
      if (stopReason !== "answered") return finish(content, stopReason, step);

      const { grounded, unsupported } = checkAgainstTools(textOf(content), input, toolCalls);
      if (grounded) return finish(content, "answered", step);

      // A tool request left hanging must be followed by its result, so such a reply cannot be corrected.
      const canCorrect = corrections < limits.maxCorrections && step < limits.maxSteps && toolUses.length === 0;
      if (!canCorrect) return finish([], "ungrounded", step, unsupported);
      corrections += 1;
      transcript.push(correctionRequest(unsupported));
      continue;
    }

    for (const { id, name, input: toolInput } of toolUses) {
      emit(input.onEvent, { type: "tool_call_started", id, name, input: toolInput });
    }
    const calls = await Promise.all(
      // In parallel: reads are independent, and so are proposals, since none changes the books.
      toolUses.map(async (toolUse) => {
        const call = await callTool(input, toolUse, limits, deadline);
        emit(input.onEvent, { type: "tool_call_finished", call });
        return call;
      }),
    );
    toolCalls.push(...calls);
    transcript.push({ role: "user", content: calls.map(toToolResultBlock) });
  }

  // Out of steps: whatever the model last wrote alongside its tool calls is all there is.
  return finish(lastReply, "max_steps", limits.maxSteps);

  function finish(
    content: readonly { type: string }[],
    stopReason: AgentStopReason,
    steps: number,
    unsupportedFigures: readonly string[] = [],
  ): AgentRunResult {
    return { answer: textOf(content), stopReason, steps, toolCalls, unsupportedFigures, corrections, usage, transcript };
  }
}

/**
 * Checks an answer against this run's tool calls only. Figures from earlier turns do not count:
 * the conversation comes from the client, which could have written the assistant's lines itself.
 */
function checkAgainstTools(answer: string, { context, messages, names }: RunAgentInput, toolCalls: readonly AgentToolCall[]) {
  const question = messages.at(-1)?.content ?? "";
  const evidence = collectEvidence({
    toolCalls,
    now: context.now,
    ...(names && { names }),
    question: typeof question === "string" ? question : textOf(question),
  });
  return checkAnswer(answer, evidence);
}

/** What the model is told when a tool is too slow. Like any tool failure, it must not guess. */
const TOOL_TOO_SLOW = "The books took too long to answer. Tell the owner you could not check just now, and do not guess.";

async function callTool(
  input: RunAgentInput,
  toolUse: ToolUseBlock,
  limits: AgentLimits,
  deadline: Deadline,
): Promise<AgentToolCall> {
  const started = Date.now();
  let result: ToolResult;
  try {
    // Abandoning a slow call is safe: read tools change nothing, and a write tool's proposal that
    // lands after its timeout never reaches the owner, so it cannot be approved and simply expires.
    result = await withTimeout(() => input.toolbox.run(toolUse.name, toolUse.input, input.context), {
      scope: "tool",
      timeoutMs: Math.min(limits.toolTimeoutMs, deadline.remainingMs()),
      parent: deadline.signal,
    });
  } catch (error) {
    // Only this call's own timeout is the model's to hear about; the run ending is not.
    if (!(error instanceof AgentTimeoutError) || error.scope !== "tool" || deadline.signal.aborted) throw error;
    result = { ok: false, tool: toolUse.name, error: { code: "TOOL_TIMEOUT", message: TOOL_TOO_SLOW } };
  }
  return { id: toolUse.id, name: toolUse.name, input: toolUse.input, result, durationMs: Date.now() - started };
}

/**
 * Hands an event to the listener, if any. Progress is a side channel: a listener that throws (say,
 * writing to a socket that just closed) must not cost the owner their answer.
 */
function emit(listener: AgentEventListener | undefined, event: AgentEvent): void {
  if (!listener) return;
  try {
    listener(event);
  } catch {
    // Ignored on purpose; see above.
  }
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
