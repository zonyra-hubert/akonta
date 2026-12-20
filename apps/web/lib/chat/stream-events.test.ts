import { describe, expect, it } from "vitest";
import { ChatStreamError, readChatEvents, readNdjson, type ChatStreamEvent } from "./stream-events";

/** A byte stream that delivers `chunks` one at a time, split exactly where given. */
function streamOf(...chunks: (string | Uint8Array)[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
      controller.close();
    },
  });
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of iterable) items.push(item);
  return items;
}

const TOOL_CALL = { type: "tool-call", id: "t1", name: "get_revenue", input: { period: "today" } } as const;
const TOOL_RESULT = { ...TOOL_CALL, type: "tool-result", ok: true, output: { revenue: { pesewas: 100 } } } as const;
const ANSWER = {
  type: "answer",
  answer: "You made GHS 1.00 today.",
  stopReason: "answered",
  toolCalls: [{ id: "t1", name: "get_revenue", input: { period: "today" }, ok: true, output: {} }],
  steps: 2,
  usage: { inputTokens: 10, outputTokens: 5 },
} as const;

const line = (value: unknown) => `${JSON.stringify(value)}\n`;

describe("readNdjson", () => {
  it("yields one value per line", async () => {
    expect(await collect(readNdjson(streamOf('{"a":1}\n{"b":2}\n')))).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("joins lines split across chunks", async () => {
    expect(await collect(readNdjson(streamOf('{"a":', '1}\n{"b"', ":2}\n")))).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("joins a multi-byte character split across chunks", async () => {
    const bytes = new TextEncoder().encode('{"name":"Ama’s Kitchen"}\n');
    const cut = bytes.indexOf(0xe2) + 1; // inside the three bytes of ’
    expect(await collect(readNdjson(streamOf(bytes.slice(0, cut), bytes.slice(cut))))).toEqual([{ name: "Ama’s Kitchen" }]);
  });

  it("keeps a last line with no trailing newline and skips blank lines", async () => {
    expect(await collect(readNdjson(streamOf('\n{"a":1}\n\n  \n{"b":2}')))).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("yields nothing for an empty body", async () => {
    expect(await collect(readNdjson(streamOf()))).toEqual([]);
  });

  it("throws ChatStreamError on a line that is not JSON", async () => {
    await expect(collect(readNdjson(streamOf('{"a":1}\n<html>oops</html>\n')))).rejects.toBeInstanceOf(ChatStreamError);
  });

  it("cancels the body when the consumer stops early", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"a":1}\n'));
      },
      cancel() {
        cancelled = true;
      },
    });
    for await (const value of readNdjson(body)) {
      expect(value).toEqual({ a: 1 });
      break;
    }
    expect(cancelled).toBe(true);
  });
});

describe("readChatEvents", () => {
  it("yields every kind of event the API sends", async () => {
    const error = { type: "error", error: { code: "CHAT_TIMEOUT", message: "Too long." } };
    const failed = { ...TOOL_CALL, type: "tool-result", ok: false, error: { code: "INVALID_INPUT", message: "Bad period." } };
    const events = await collect(
      readChatEvents(streamOf(line(TOOL_CALL), line(TOOL_RESULT), line(failed), line(ANSWER), line(error))),
    );
    expect(events.map((event: ChatStreamEvent) => event.type)).toEqual([
      "tool-call",
      "tool-result",
      "tool-result",
      "answer",
      "error",
    ]);
    expect(events[1]).toEqual(TOOL_RESULT);
  });

  it.each([
    ["an unknown event type", { type: "surprise" }],
    ["a tool result with neither output nor error", { ...TOOL_CALL, type: "tool-result" }],
    ["a failed tool result without an error", { ...TOOL_CALL, type: "tool-result", ok: false }],
    ["an answer with an unknown stop reason", { ...ANSWER, stopReason: "bored" }],
    ["a tool call without an id", { ...TOOL_CALL, id: "" }],
    ["a bare value", 42],
  ])("throws ChatStreamError on %s", async (_label, value) => {
    await expect(collect(readChatEvents(streamOf(line(value))))).rejects.toBeInstanceOf(ChatStreamError);
  });

  it("yields the events before a broken line", async () => {
    const seen: ChatStreamEvent[] = [];
    await expect(
      (async () => {
        for await (const event of readChatEvents(streamOf(line(TOOL_CALL), "nope\n"))) seen.push(event);
      })(),
    ).rejects.toBeInstanceOf(ChatStreamError);
    expect(seen).toEqual([TOOL_CALL]);
  });
});
