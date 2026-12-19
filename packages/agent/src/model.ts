import type { ClaudeToolDefinition } from "./tool-definition.js";

/**
 * The slice of the Claude Messages API the agent loop speaks. Mirrored here rather than imported
 * from the SDK so the loop can be driven by a scripted fake in tests, and so swapping the client
 * (a proxy, a different SDK version) never touches the loop.
 */

/** Plain text written by the owner or the model. */
export interface TextBlock {
  readonly type: "text";
  readonly text: string;
}

/** The model asking to run a tool. `id` ties the result back to the request. */
export interface ToolUseBlock {
  readonly type: "tool_use";
  readonly id: string;
  readonly name: string;
  readonly input: unknown;
}

/** What a tool came to, sent back to the model in a user turn. */
export interface ToolResultBlock {
  readonly type: "tool_result";
  readonly tool_use_id: string;
  /** JSON text of the tool's output or error. */
  readonly content: string;
  /** Tells the model the call failed, so it fixes its arguments or says it could not find out. */
  readonly is_error?: boolean;
}

export type ContentBlock = TextBlock | ToolUseBlock | ToolResultBlock;

export interface ConversationMessage {
  readonly role: "user" | "assistant";
  readonly content: string | readonly ContentBlock[];
}

/** Why the model stopped writing. Anything the loop does not know is treated as finished. */
export type ModelStopReason = "end_turn" | "tool_use" | "max_tokens" | "stop_sequence" | "refusal" | (string & {});

export interface ModelRequest {
  readonly system: string;
  readonly messages: readonly ConversationMessage[];
  readonly tools: readonly ClaudeToolDefinition[];
  readonly maxTokens: number;
}

export interface ModelUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface ModelResponse {
  /** Only text and tool_use blocks matter to the loop; other block types are ignored. */
  readonly content: readonly (TextBlock | ToolUseBlock | { readonly type: string })[];
  readonly stopReason: ModelStopReason | null;
  readonly usage: ModelUsage;
}

/** Anything that can answer one Messages API call. Must give up when `signal` aborts. */
export interface ModelClient {
  createMessage(request: ModelRequest, options: { readonly signal: AbortSignal }): Promise<ModelResponse>;
}

export function isTextBlock(block: { readonly type: string }): block is TextBlock {
  return block.type === "text";
}

export function isToolUseBlock(block: { readonly type: string }): block is ToolUseBlock {
  return block.type === "tool_use";
}
