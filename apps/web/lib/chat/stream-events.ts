import { z } from "zod";

/**
 * The events `POST /v1/chat/stream` sends, one JSON object per line (see the API's
 * chat-events.ts). Validated here because the browser renders them: anything unexpected is
 * treated as a broken stream, never shown.
 */

const chatErrorSchema = z.object({ code: z.string(), message: z.string() });

const toolCallFields = { id: z.string().min(1), name: z.string().min(1), input: z.unknown() };

/** A finished tool call: its validated output, or the error the agent was given. */
export const chatToolCallSchema = z.discriminatedUnion("ok", [
  z.object({ ...toolCallFields, ok: z.literal(true), output: z.unknown() }),
  z.object({ ...toolCallFields, ok: z.literal(false), error: chatErrorSchema }),
]);

export type ChatToolCall = z.infer<typeof chatToolCallSchema>;

/** `ungrounded`: the agent stated a figure the books do not back up, so the API withheld its answer. */
export const chatStopReasonSchema = z.enum(["answered", "max_steps", "max_tokens", "refused", "ungrounded"]);

export const chatStreamEventSchema = z.union([
  z.object({ type: z.literal("tool-call"), ...toolCallFields }),
  z.intersection(z.object({ type: z.literal("tool-result") }), chatToolCallSchema),
  z.object({
    type: z.literal("answer"),
    answer: z.string(),
    stopReason: chatStopReasonSchema,
    toolCalls: z.array(chatToolCallSchema),
    steps: z.number().int().nonnegative(),
    usage: z.object({ inputTokens: z.number(), outputTokens: z.number() }),
  }),
  z.object({ type: z.literal("error"), error: chatErrorSchema }),
]);

export type ChatStreamEvent = z.infer<typeof chatStreamEventSchema>;

/** The stream broke: a line was not JSON, or not an event we know. */
export class ChatStreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChatStreamError";
  }
}

/**
 * Yields each JSON value of a newline-delimited JSON byte stream as soon as its line is complete.
 * Lines may be split across chunks anywhere, even inside a multi-byte character. Blank lines are
 * skipped and a last line without a trailing newline still counts.
 *
 * @throws ChatStreamError on a line that is not valid JSON.
 */
export async function* readNdjson(body: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffered += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = buffered.split("\n");
      buffered = done ? "" : (lines.pop() ?? "");
      for (const line of lines) {
        if (line.trim() !== "") yield parseLine(line);
      }
      if (done) return;
    }
  } finally {
    // Stopping early (a consumer that breaks out) cancels the request instead of leaking it.
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function parseLine(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    throw new ChatStreamError("The assistant sent a garbled reply.");
  }
}

/**
 * Yields each validated chat event from the API's NDJSON stream.
 *
 * @throws ChatStreamError on a line that is not JSON or not a known event.
 */
export async function* readChatEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<ChatStreamEvent> {
  for await (const value of readNdjson(body)) {
    const parsed = chatStreamEventSchema.safeParse(value);
    if (!parsed.success) throw new ChatStreamError("The assistant sent a reply we did not understand.");
    yield parsed.data;
  }
}
