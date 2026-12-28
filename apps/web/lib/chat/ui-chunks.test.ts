import { createUIMessageStream, readUIMessageStream, type UIMessage, type UIMessageChunk } from "ai";
import { describe, expect, it } from "vitest";
import { ChatStreamError, type ChatStreamEvent } from "./stream-events";
import { STREAM_CUT_OFF, STREAM_GARBLED, pipeChatEvents, toUIChunks } from "./ui-chunks";

const TOOL_CALL = { type: "tool-call", id: "t1", name: "get_revenue", input: { period: "today" } } as const;
const TOOL_OK = { ...TOOL_CALL, type: "tool-result", ok: true, output: { revenue: 1 } } as const;
const TOOL_FAILED = {
  ...TOOL_CALL,
  type: "tool-result",
  ok: false,
  error: { code: "TOOL_TIMEOUT", message: "Tell the owner you could not check just now, and do not guess." },
} as const;
const ANSWER: Extract<ChatStreamEvent, { type: "answer" }> = {
  type: "answer",
  answer: "You made GHS 330.00 today.",
  stopReason: "answered",
  toolCalls: [],
  steps: 2,
  usage: { inputTokens: 1, outputTokens: 1 },
};
const ERROR = { type: "error", error: { code: "CHAT_TIMEOUT", message: "That took too long to work out." } } as const;

async function* eventsOf(...events: ChatStreamEvent[]): AsyncGenerator<ChatStreamEvent> {
  yield* events;
}

async function pipe(events: AsyncIterable<ChatStreamEvent>): Promise<UIMessageChunk[]> {
  const chunks: UIMessageChunk[] = [];
  let n = 0;
  await pipeChatEvents(events, { write: (chunk) => chunks.push(chunk) }, () => `text_${++n}`);
  return chunks;
}

describe("toUIChunks", () => {
  it("draws a dynamic tool card when a tool starts", () => {
    expect(toUIChunks(TOOL_CALL, "x")).toEqual([
      { type: "tool-input-available", toolCallId: "t1", toolName: "get_revenue", input: { period: "today" }, dynamic: true },
    ]);
  });

  it("fills the card with the tool's output", () => {
    expect(toUIChunks(TOOL_OK, "x")).toEqual([
      { type: "tool-output-available", toolCallId: "t1", output: { revenue: 1 }, dynamic: true },
    ]);
  });

  it("marks a failed tool with its code, never the message meant for the model", () => {
    const chunks = toUIChunks(TOOL_FAILED, "x");
    expect(chunks).toEqual([{ type: "tool-output-error", toolCallId: "t1", errorText: "TOOL_TIMEOUT", dynamic: true }]);
    expect(JSON.stringify(chunks)).not.toContain("do not guess");
  });

  it("writes the answer as one finished text part", () => {
    expect(toUIChunks(ANSWER, "a1")).toEqual([
      { type: "text-start", id: "a1" },
      { type: "text-delta", id: "a1", delta: "You made GHS 330.00 today." },
      { type: "text-end", id: "a1" },
      { type: "finish", finishReason: "stop" },
    ]);
  });

  it.each([
    ["max_tokens", "length"],
    ["refused", "content-filter"],
    ["max_steps", "other"],
    ["ungrounded", "content-filter"],
  ] as const)("finishes a %s answer with %s", (stopReason, finishReason) => {
    expect(toUIChunks({ ...ANSWER, stopReason }, "a1").at(-1)).toEqual({ type: "finish", finishReason });
  });

  it("passes the API's error message on as the chat error", () => {
    expect(toUIChunks(ERROR, "x")).toEqual([{ type: "error", errorText: "That took too long to work out." }]);
  });
});

describe("pipeChatEvents", () => {
  it("starts the message, then tools, then the answer", async () => {
    const chunks = await pipe(eventsOf(TOOL_CALL, TOOL_OK, ANSWER));
    expect(chunks.map((chunk) => chunk.type)).toEqual([
      "start",
      "tool-input-available",
      "tool-output-available",
      "text-start",
      "text-delta",
      "text-end",
      "finish",
    ]);
  });

  it("ends with the API's error", async () => {
    const chunks = await pipe(eventsOf(TOOL_CALL, TOOL_FAILED, ERROR));
    expect(chunks.at(-1)).toEqual({ type: "error", errorText: ERROR.error.message });
  });

  it("reports a stream that stops before the answer as cut off", async () => {
    const chunks = await pipe(eventsOf(TOOL_CALL));
    expect(chunks.at(-1)).toEqual({ type: "error", errorText: STREAM_CUT_OFF });
  });

  it("reports a garbled stream without leaking details", async () => {
    async function* broken(): AsyncGenerator<ChatStreamEvent> {
      yield TOOL_CALL;
      throw new ChatStreamError("line 2 was not JSON");
    }
    const chunks = await pipe(broken());
    expect(chunks.at(-1)).toEqual({ type: "error", errorText: STREAM_GARBLED });
  });

  it("lets unexpected failures through for the route to handle", async () => {
    // eslint-disable-next-line require-yield -- the stream fails on its first read, before any event
    async function* failing(): AsyncGenerator<ChatStreamEvent> {
      throw new TypeError("network reset");
    }
    await expect(pipe(failing())).rejects.toThrow("network reset");
  });

  it("draws a card for a result whose call was never announced", async () => {
    const chunks = await pipe(eventsOf(TOOL_OK, ANSWER));
    expect(chunks.slice(1, 3)).toEqual([
      { type: "tool-input-available", toolCallId: "t1", toolName: "get_revenue", input: { period: "today" }, dynamic: true },
      { type: "tool-output-available", toolCallId: "t1", output: { revenue: 1 }, dynamic: true },
    ]);
  });

  it("ignores anything after the answer", async () => {
    const chunks = await pipe(eventsOf(ANSWER, TOOL_CALL, ERROR));
    expect(chunks.at(-1)).toEqual({ type: "finish", finishReason: "stop" });
  });
});

describe("pipeChatEvents with the AI SDK", () => {
  /** Runs the chunks through the SDK's own message assembly, as useChat does in the browser. */
  async function assemble(...events: ChatStreamEvent[]) {
    const stream = createUIMessageStream({ execute: ({ writer }) => pipeChatEvents(eventsOf(...events), writer, () => "text_1") });
    let last: UIMessage | undefined;
    for await (const message of readUIMessageStream({ stream, onError: () => {} })) last = message;
    return last;
  }

  it("builds one assistant message with a finished tool card and the answer", async () => {
    const message = await assemble(TOOL_CALL, TOOL_OK, ANSWER);
    expect(message?.parts).toEqual([
      expect.objectContaining({
        type: "dynamic-tool",
        toolName: "get_revenue",
        toolCallId: "t1",
        state: "output-available",
        input: { period: "today" },
        output: { revenue: 1 },
      }),
      expect.objectContaining({ type: "text", text: "You made GHS 330.00 today.", state: "done" }),
    ]);
  });

  it("shows the explanation when an answer was withheld", async () => {
    const withheld = { ...ANSWER, stopReason: "ungrounded", answer: "I could not match every figure to your books." } as const;
    const message = await assemble(TOOL_CALL, TOOL_OK, withheld);
    expect(message?.parts.at(-1)).toEqual(expect.objectContaining({ type: "text", text: withheld.answer, state: "done" }));
  });

  it("marks a failed tool card with its error code", async () => {
    const message = await assemble(TOOL_CALL, TOOL_FAILED, ANSWER);
    expect(message?.parts[0]).toEqual(expect.objectContaining({ state: "output-error", errorText: "TOOL_TIMEOUT" }));
  });
});
