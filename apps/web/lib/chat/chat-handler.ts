import { createUIMessageStream, createUIMessageStreamResponse, generateId } from "ai";
import { ApiError, type UserApi } from "@/lib/api/client";
import { chatRouteBodySchema, questionSchema, toChatTurns } from "./conversation";
import type { ChatStreamEvent } from "./stream-events";
import { STREAM_GARBLED, pipeChatEvents } from "./ui-chunks";

export interface ChatHandlerDependencies {
  /** The signed-in user, or null. */
  readonly currentUser: () => Promise<{ readonly id: string; readonly businessId: string | null } | null>;
  /** The API, acting for that user. */
  readonly apiFor: (userId: string) => Pick<UserApi, "streamChat">;
  readonly newId?: () => string;
}

/**
 * `POST /api/chat`: the endpoint useChat talks to. Checks the session, turns the browser's
 * message history into the API's text conversation, and relays the agent's progress as an AI SDK
 * UI message stream.
 *
 * Failures before streaming are plain-text responses, because useChat shows a failed response's
 * body as the error: the owner reads a sentence, not JSON. Closing the chat aborts the request,
 * which cancels the agent's run on the API.
 */
export function createChatHandler({ currentUser, apiFor, newId = generateId }: ChatHandlerDependencies) {
  return async function handleChat(request: Request): Promise<Response> {
    const user = await currentUser();
    if (!user) return plainText(401, "Your session has ended. Sign in again to keep chatting.");
    if (!user.businessId) return plainText(403, "Set up your business before asking about it.");

    const body = chatRouteBodySchema.safeParse(await request.json().catch(() => undefined));
    if (!body.success) return plainText(400, "That message could not be sent. Refresh the page and try again.");

    const turns = toChatTurns(body.data.messages);
    const last = turns.at(-1);
    const question = last?.role === "user" ? questionSchema.safeParse(last.content) : undefined;
    if (!question?.success) {
      return plainText(400, question?.error.issues[0]?.message ?? "Ask a question.");
    }
    turns[turns.length - 1] = { role: "user", content: question.data };

    let events: AsyncGenerator<ChatStreamEvent>;
    try {
      events = await apiFor(user.id).streamChat(turns, { signal: request.signal });
    } catch (error) {
      return failedBeforeStreaming(error);
    }

    const stream = createUIMessageStream({
      execute: ({ writer }) => pipeChatEvents(events, writer, newId),
      // Anything pipeChatEvents did not handle (a dropped connection): keep the details server-side.
      onError: (error) => {
        console.error(error);
        return STREAM_GARBLED;
      },
    });
    return createUIMessageStreamResponse({ stream });
  };
}

/** The API turned the question away or could not be reached; tell the owner what they can do. */
function failedBeforeStreaming(error: unknown): Response {
  if (!(error instanceof ApiError)) {
    console.error(error);
    return plainText(500, STREAM_GARBLED);
  }
  // Unreachable API (status 0) reads as the assistant being away, which is what it is to the owner.
  if (error.status === 0) return plainText(503, "The assistant is unavailable right now. Try again shortly.");
  if (error.status >= 500 && error.code === "UNEXPECTED_RESPONSE") return plainText(502, STREAM_GARBLED);
  return plainText(error.status, error.message);
}

function plainText(status: number, message: string): Response {
  return new Response(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
