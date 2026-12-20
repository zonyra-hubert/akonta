import { z } from "zod";
import type { ChatTurn } from "@/lib/api/client";

/** Mirrors the API's limits for POST /v1/chat/stream. */
export const MAX_CHAT_TURNS = 20;
export const MAX_CHAT_TURN_LENGTH = 2_000;
/** Most UI messages the browser may send in one request, before trimming to MAX_CHAT_TURNS. */
export const MAX_UI_MESSAGES = 200;

/**
 * The body useChat posts to /api/chat: its whole message history. Only the fields we read are
 * checked; everything else in a part (tool output, state) is the browser's copy and is ignored,
 * because tool calls are always rebuilt on the server.
 */
export const chatRouteBodySchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["system", "user", "assistant"]),
        parts: z.array(z.looseObject({ type: z.string() })),
      }),
    )
    .min(1)
    .max(MAX_UI_MESSAGES),
});

export type ChatRouteMessage = z.infer<typeof chatRouteBodySchema>["messages"][number];

/** The owner's new question: what they typed, trimmed, within the API's limit. */
export const questionSchema = z
  .string()
  .trim()
  .min(1, "Ask a question.")
  .max(MAX_CHAT_TURN_LENGTH, `Keep your question under ${MAX_CHAT_TURN_LENGTH} characters.`);

/** The text of a message's text parts, joined; tool cards and anything else are left out. */
export function messageText(message: Pick<ChatRouteMessage, "parts">): string {
  return message.parts
    .flatMap((part) => (part.type === "text" && typeof part.text === "string" ? [part.text] : []))
    .join("\n\n")
    .trim();
}

/**
 * Turns the chat history into the plain-text conversation the API accepts: owner and assistant
 * turns alternating, starting with the owner, at most {@link MAX_CHAT_TURNS} of them.
 *
 * - System messages and messages without text (an answer that failed) are dropped.
 * - When the same side speaks twice in a row (a question that never got an answer), only the
 *   later message is kept.
 * - Earlier turns longer than the API allows are shortened; the last one is left alone so the
 *   caller can reject an overlong question instead of silently cutting it.
 */
export function toChatTurns(messages: readonly ChatRouteMessage[]): ChatTurn[] {
  const turns: ChatTurn[] = [];
  for (const message of messages) {
    if (message.role === "system") continue;
    const content = messageText(message);
    if (content === "") continue;
    if (turns.at(-1)?.role === message.role) turns.pop();
    turns.push({ role: message.role, content });
  }

  const recent = turns.slice(-MAX_CHAT_TURNS);
  if (recent[0]?.role === "assistant") recent.shift();
  return recent.map((turn, i) => (i === recent.length - 1 ? turn : { ...turn, content: clip(turn.content) }));
}

function clip(text: string): string {
  return text.length <= MAX_CHAT_TURN_LENGTH ? text : `${text.slice(0, MAX_CHAT_TURN_LENGTH - 1).trimEnd()}…`;
}
