import {
  ALL_TOOLS,
  buildSystemPrompt,
  createToolbox,
  runAgent,
  type ActionProposals,
  type AgentDataSource,
  type AgentEvent,
  type AgentLimits,
  type AgentStopReason,
  type AgentToolCall,
  type ModelClient,
  type ModelUsage,
  type Toolbox,
} from "@akonta/agent";
import { z } from "zod";
import type { ChatProgressEvent, ChatProgressListener } from "./chat-events.js";

/** Longest single message accepted, in characters. Questions are short; this stops pasted essays. */
export const MAX_CHAT_MESSAGE_LENGTH = 2_000;
/** Most messages a conversation may carry. Older turns should be dropped by the client. */
export const MAX_CHAT_MESSAGES = 20;

const chatMessageSchema = z
  .object({
    role: z.enum(["user", "assistant"], "Role must be user or assistant."),
    content: z
      .string("Message content must be text.")
      .trim()
      .min(1, "Messages cannot be empty.")
      .max(MAX_CHAT_MESSAGE_LENGTH, `Keep each message under ${MAX_CHAT_MESSAGE_LENGTH} characters.`),
  })
  .strict();

/**
 * `POST /v1/chat` body: the conversation so far as plain text, oldest first, ending with the
 * owner's new question. Only text crosses this boundary: tool calls and results are rebuilt on
 * the server every time, so a client can never feed the agent a fake tool result.
 */
export const chatRequestSchema = z
  .object({
    messages: z
      .array(chatMessageSchema)
      .min(1, "Ask a question.")
      .max(MAX_CHAT_MESSAGES, `Send at most ${MAX_CHAT_MESSAGES} messages; drop the oldest ones.`)
      .refine((messages) => messages.every((message, i) => message.role === (i % 2 === 0 ? "user" : "assistant")), {
        message: "Messages must alternate, starting with the owner.",
      })
      .refine((messages) => messages.at(-1)?.role === "user", { message: "The last message must be the owner's." }),
  })
  .strict();

export type ChatRequest = z.output<typeof chatRequestSchema>;

/**
 * One tool call as the client sees it: enough to draw a card, nothing internal. `id` matches the
 * `tool-call` event that announced it on the stream.
 */
export type ChatToolCall =
  | { readonly id: string; readonly name: string; readonly input: unknown; readonly ok: true; readonly output: unknown }
  | {
      readonly id: string;
      readonly name: string;
      readonly input: unknown;
      readonly ok: false;
      readonly error: { code: string; message: string };
    };

export interface ChatAnswer {
  readonly answer: string;
  readonly stopReason: AgentStopReason;
  readonly toolCalls: readonly ChatToolCall[];
  readonly steps: number;
  readonly usage: ModelUsage;
}

export interface AnswerQuestionOptions {
  readonly signal?: AbortSignal;
  /** Told about each tool call as it starts and finishes, for streaming progress to the owner. */
  readonly onProgress?: ChatProgressListener;
}

export type AnswerQuestion = (businessId: string, request: ChatRequest, options?: AnswerQuestionOptions) => Promise<ChatAnswer>;

export interface AnswerQuestionDependencies {
  readonly model: ModelClient;
  readonly data: AgentDataSource;
  /** The business's display name for the prompt; null if unknown. */
  readonly businessName: (businessId: string) => Promise<string | null>;
  readonly limits?: Partial<AgentLimits>;
  /**
   * Where the agent's write tools store changes for the owner to approve. With it, the agent is
   * offered create_invoice and send_reminder and told how approval works; without it, chat stays
   * read-only.
   */
  readonly proposals?: ActionProposals;
  /** Defaults to every tool with `proposals`, the read-only ones without. */
  readonly toolbox?: Toolbox;
  readonly now?: () => Date;
  /** Told when the guardrail withholds an answer, so operators can see how often it happens. */
  readonly onWithheld?: (withheld: WithheldAnswer) => void;
}

export interface WithheldAnswer {
  readonly businessId: string;
  /** The figures no tool returned, as the model wrote them. */
  readonly unsupportedFigures: readonly string[];
  /** Rewrites the model was given before the answer was withheld. */
  readonly corrections: number;
}

/** What the owner reads when the agent did not finish with a proper answer. */
export const FALLBACK_ANSWERS: Readonly<Record<Exclude<AgentStopReason, "answered">, string>> & {
  readonly empty: string;
} = {
  max_steps: "I could not finish working that out. Try asking a simpler or more specific question.",
  max_tokens: "My answer was cut short. Try asking about one thing at a time.",
  refused: "I can't help with that. Ask me about your sales, payments or invoices.",
  ungrounded:
    "I could not match every figure in my answer to your books, so I won't guess. Try asking again, or about one thing at a time.",
  empty: "I don't have an answer for that. Try asking about your sales, payments or invoices.",
};

/**
 * Answers an owner's question about their business by running the agent. The business comes
 * from the authenticated session and is fixed in the tool context; nothing in the conversation
 * can change it.
 *
 * @throws ModelError, AgentTimeoutError or AgentAbortedError from the run, for the route to map.
 */
export function createAnswerQuestion({
  model,
  data,
  businessName,
  limits,
  proposals,
  toolbox = createToolbox(proposals ? ALL_TOOLS : undefined),
  now = () => new Date(),
  onWithheld,
}: AnswerQuestionDependencies): AnswerQuestion {
  return async (businessId, request, options = {}) => {
    const runAt = now();
    const name = await businessName(businessId);
    const result = await runAgent({
      model,
      toolbox,
      context: { businessId, now: runAt, data, ...(proposals && { proposals }) },
      system: buildSystemPrompt({ now: runAt, businessName: name ?? undefined, canProposeChanges: proposals !== undefined }),
      ...(name !== null && { names: [name] }),
      messages: request.messages,
      ...(limits && { limits }),
      ...(options.signal && { signal: options.signal }),
      ...(options.onProgress && { onEvent: toProgressListener(options.onProgress) }),
    });

    if (result.stopReason === "ungrounded") {
      onWithheld?.({ businessId, unsupportedFigures: result.unsupportedFigures, corrections: result.corrections });
    }
    return {
      answer: answerText(result.stopReason, result.answer),
      stopReason: result.stopReason,
      toolCalls: result.toolCalls.map(toChatToolCall),
      steps: result.steps,
      usage: result.usage,
    };
  };
}

/**
 * The model's text when it answered; otherwise a fixed explanation. A reply cut off mid-sentence
 * or left unfinished after tool calls could state a half-worked-out figure, and an ungrounded one
 * states a made-up figure, so none of them are shown.
 */
function answerText(stopReason: AgentStopReason, answer: string): string {
  if (stopReason !== "answered") return FALLBACK_ANSWERS[stopReason];
  return answer === "" ? FALLBACK_ANSWERS.empty : answer;
}

function toChatToolCall({ id, name, input, result }: AgentToolCall): ChatToolCall {
  return result.ok
    ? { id, name, input, ok: true, output: result.output }
    : { id, name, input, ok: false, error: { code: result.error.code, message: result.error.message } };
}

/** Adapts the agent's events to the client-facing shape, dropping internals like timings. */
function toProgressListener(onProgress: ChatProgressListener): (event: AgentEvent) => void {
  return (event) => onProgress(toProgressEvent(event));
}

function toProgressEvent(event: AgentEvent): ChatProgressEvent {
  if (event.type === "tool_call_started") {
    return { type: "tool-call", id: event.id, name: event.name, input: event.input };
  }
  return { type: "tool-result", ...toChatToolCall(event.call) };
}
