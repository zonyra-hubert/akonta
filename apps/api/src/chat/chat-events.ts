import type { ChatAnswer, ChatToolCall } from "./answer-question.js";

/**
 * What `POST /v1/chat/stream` sends, one JSON object per line, in order:
 *
 * - `tool-call` when the agent starts a tool, so the client can show a card straight away;
 * - `tool-result` when that tool comes back (same `id`), with its output or error;
 * - then exactly one of `answer` (the finished reply, as `POST /v1/chat` would return it) or
 *   `error` (the run failed; same codes and messages as the non-streaming endpoint).
 *
 * Nothing follows `answer` or `error`. A stream that ends without either was cut off.
 */
export type ChatStreamEvent = ChatProgressEvent | ChatOutcomeEvent;

/** Sent while the agent is still working. */
export type ChatProgressEvent =
  | { readonly type: "tool-call"; readonly id: string; readonly name: string; readonly input: unknown }
  | ({ readonly type: "tool-result" } & ChatToolCall);

/** The last event of every stream. */
export type ChatOutcomeEvent =
  | ({ readonly type: "answer" } & ChatAnswer)
  | { readonly type: "error"; readonly error: { readonly code: string; readonly message: string } };

export type ChatProgressListener = (event: ChatProgressEvent) => void;
