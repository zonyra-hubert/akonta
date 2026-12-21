import type { FinishReason, UIMessageChunk } from "ai";
import { ChatStreamError, type ChatStreamEvent } from "./stream-events";

/**
 * Translates the API's chat events into the AI SDK's UI message stream, which useChat renders:
 * every tool call becomes a dynamic tool part (shown as a card), and the checked answer becomes
 * one text part.
 *
 * The answer arrives whole, after the tools, rather than token by token: the API replaces an
 * unfinished reply with a fixed explanation, so text is only shown once it is final.
 */

/** What the owner reads when the stream breaks off before an answer or error arrived. */
export const STREAM_CUT_OFF = "The answer was cut off. Please ask again.";
/** What the owner reads when the API sent something we could not understand. */
export const STREAM_GARBLED = "Something went wrong while answering. Please ask again.";

export type StopReason = Extract<ChatStreamEvent, { type: "answer" }>["stopReason"];

const FINISH_REASONS: Readonly<Record<StopReason, FinishReason>> = {
  answered: "stop",
  max_tokens: "length",
  refused: "content-filter",
  max_steps: "other",
  ungrounded: "content-filter",
};

/** Anything that accepts UI chunks; the AI SDK's stream writer, or an array in tests. */
export interface ChunkSink {
  write(chunk: UIMessageChunk): void;
}

/**
 * The chunks for one event. `textId` names the answer's text part.
 *
 * A failed tool's `errorText` is its error code, not the message: those messages are written for
 * the model ("do not guess"), and the card puts the code into the owner's words instead.
 */
export function toUIChunks(event: ChatStreamEvent, textId: string): UIMessageChunk[] {
  switch (event.type) {
    case "tool-call":
      return [{ type: "tool-input-available", toolCallId: event.id, toolName: event.name, input: event.input, dynamic: true }];
    case "tool-result":
      return event.ok
        ? [{ type: "tool-output-available", toolCallId: event.id, output: event.output, dynamic: true }]
        : [{ type: "tool-output-error", toolCallId: event.id, errorText: event.error.code, dynamic: true }];
    case "answer":
      return [
        { type: "text-start", id: textId },
        { type: "text-delta", id: textId, delta: event.answer },
        { type: "text-end", id: textId },
        { type: "finish", finishReason: FINISH_REASONS[event.stopReason] },
      ];
    case "error":
      return [{ type: "error", errorText: event.error.message }];
  }
}

/**
 * Writes a whole chat stream to `sink`, starting the assistant's message and ending it with the
 * answer or an error. A stream that ends early, breaks, or sends a result for a call it never
 * announced still leaves the UI in a sensible state.
 *
 * @param newId makes ids for the answer's text part.
 */
export async function pipeChatEvents(
  events: AsyncIterable<ChatStreamEvent>,
  sink: ChunkSink,
  newId: () => string,
): Promise<void> {
  const announced = new Set<string>();
  sink.write({ type: "start" });
  try {
    for await (const event of events) {
      // The UI can only attach a result to a card it has; draw one if the call was never announced.
      if (event.type === "tool-result" && !announced.has(event.id)) {
        sink.write({ type: "tool-input-available", toolCallId: event.id, toolName: event.name, input: event.input, dynamic: true });
      }
      if (event.type === "tool-call" || event.type === "tool-result") announced.add(event.id);

      for (const chunk of toUIChunks(event, newId())) sink.write(chunk);
      if (event.type === "answer" || event.type === "error") return;
    }
    sink.write({ type: "error", errorText: STREAM_CUT_OFF });
  } catch (error) {
    if (!(error instanceof ChatStreamError)) throw error;
    sink.write({ type: "error", errorText: STREAM_GARBLED });
  }
}
