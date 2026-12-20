import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, type ChatTurn } from "@/lib/api/client";
import { createChatHandler } from "./chat-handler";
import type { ChatStreamEvent } from "./stream-events";
import { STREAM_GARBLED } from "./ui-chunks";

afterEach(() => {
  vi.restoreAllMocks();
});

const OWNER = { id: "user_1", businessId: "biz_1" };
const ANSWER: ChatStreamEvent = {
  type: "answer",
  answer: "You made GHS 330.00 today.",
  stopReason: "answered",
  toolCalls: [],
  steps: 2,
  usage: { inputTokens: 1, outputTokens: 1 },
};

async function* eventsOf(...events: ChatStreamEvent[]): AsyncGenerator<ChatStreamEvent> {
  yield* events;
}

function setup({
  user = OWNER as typeof OWNER | { id: string; businessId: null } | null,
  stream = async (): Promise<AsyncGenerator<ChatStreamEvent>> => eventsOf(ANSWER),
} = {}) {
  const streamChat = vi.fn<(turns: readonly ChatTurn[], options?: { signal?: AbortSignal }) => Promise<AsyncGenerator<ChatStreamEvent>>>(
    stream,
  );
  const apiFor = vi.fn(() => ({ streamChat }));
  let n = 0;
  const handle = createChatHandler({ currentUser: async () => user, apiFor, newId: () => `id_${++n}` });
  return { handle, streamChat, apiFor };
}

const userMessage = (text: string) => ({ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text }] });

function post(body: unknown): Request {
  return new Request("http://web.test/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** The UI chunks in an SSE response body. */
async function chunks(response: Response): Promise<Record<string, unknown>[]> {
  return (await response.text())
    .split("\n")
    .filter((line) => line.startsWith("data: ") && line !== "data: [DONE]")
    .map((line) => JSON.parse(line.slice(6)) as Record<string, unknown>);
}

describe("POST /api/chat", () => {
  it("streams the agent's tool cards and answer to useChat", async () => {
    const toolCall = { type: "tool-call", id: "t1", name: "get_revenue", input: { period: "today" } } as const;
    const { handle } = setup({
      stream: async () => eventsOf(toolCall, { ...toolCall, type: "tool-result", ok: true, output: { revenue: 1 } }, ANSWER),
    });
    const response = await handle(post({ messages: [userMessage("Sales today?")] }));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/text\/event-stream/);
    const types = (await chunks(response)).map((chunk) => chunk.type);
    expect(types).toEqual([
      "start",
      "tool-input-available",
      "tool-output-available",
      "text-start",
      "text-delta",
      "text-end",
      "finish",
    ]);
  });

  it("asks the API for the signed-in user with the text conversation", async () => {
    const { handle, apiFor, streamChat } = setup();
    await handle(
      post({
        messages: [
          userMessage("Hi"),
          { id: "a1", role: "assistant", parts: [{ type: "dynamic-tool", toolName: "x" }, { type: "text", text: "Hello!" }] },
          userMessage("  Sales today?  "),
        ],
      }),
    );

    expect(apiFor).toHaveBeenCalledWith("user_1");
    expect(streamChat.mock.calls[0]![0]).toEqual([
      { role: "user", content: "Hi" },
      { role: "assistant", content: "Hello!" },
      { role: "user", content: "Sales today?" },
    ]);
    expect(streamChat.mock.calls[0]![1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("answers 401 in words when signed out", async () => {
    const { handle, streamChat } = setup({ user: null });
    const response = await handle(post({ messages: [userMessage("Hi")] }));
    expect(response.status).toBe(401);
    expect(await response.text()).toMatch(/Sign in again/);
    expect(streamChat).not.toHaveBeenCalled();
  });

  it("answers 403 before onboarding", async () => {
    const { handle } = setup({ user: { id: "user_2", businessId: null } });
    expect((await handle(post({ messages: [userMessage("Hi")] }))).status).toBe(403);
  });

  it.each([
    ["a body that is not JSON", "{oops"],
    ["no messages", { messages: [] }],
    ["a history that ends with the assistant", { messages: [{ id: "a", role: "assistant", parts: [{ type: "text", text: "Hi" }] }] }],
    ["a blank question", { messages: [userMessage("   ")] }],
    ["an overlong question", { messages: [userMessage("x".repeat(2_001))] }],
  ])("answers 400 for %s without calling the API", async (_label, body) => {
    const { handle, streamChat } = setup();
    const response = await handle(post(body));
    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(streamChat).not.toHaveBeenCalled();
  });

  it.each([
    [new ApiError(503, "CHAT_UNAVAILABLE", "Chat is not set up on this server yet."), 503, "Chat is not set up on this server yet."],
    [new ApiError(429, "CHAT_RATE_LIMITED", "Too many questions at once."), 429, "Too many questions at once."],
    [new ApiError(0, "NETWORK_ERROR", "We could not reach the Akonta API."), 503, "The assistant is unavailable right now. Try again shortly."],
    [new ApiError(502, "UNEXPECTED_RESPONSE", "The API returned HTTP 502."), 502, STREAM_GARBLED],
  ])("passes on a refusal before streaming as plain words (%s)", async (error, status, message) => {
    const { handle } = setup({ stream: async () => Promise.reject(error) });
    const response = await handle(post({ messages: [userMessage("Hi")] }));
    expect(response.status).toBe(status);
    expect(await response.text()).toBe(message);
  });

  it("hides unexpected failures behind a generic message", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { handle } = setup({ stream: async () => Promise.reject(new Error("secret detail")) });
    const response = await handle(post({ messages: [userMessage("Hi")] }));
    expect(response.status).toBe(500);
    expect(await response.text()).toBe(STREAM_GARBLED);
  });

  it("turns a connection dropped mid-stream into a generic error chunk", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    async function* dropping(): AsyncGenerator<ChatStreamEvent> {
      yield { type: "tool-call", id: "t1", name: "get_revenue", input: {} };
      throw new TypeError("terminated");
    }
    const { handle } = setup({ stream: async () => dropping() });
    const streamed = await chunks(await handle(post({ messages: [userMessage("Hi")] })));
    expect(streamed.at(-1)).toEqual({ type: "error", errorText: STREAM_GARBLED });
    expect(JSON.stringify(streamed)).not.toContain("terminated");
  });
});
