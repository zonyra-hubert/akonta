import { describe, expect, it, vi } from "vitest";
import { runAgent, type RunAgentInput } from "./agent-loop.js";
import type { ToolResultBlock } from "./model.js";
import { createToolbox } from "./toolbox.js";
import { BUSINESS_A, FIXTURE, FIXTURE_NOW } from "./testing/fixture.js";
import { InMemoryAgentDataSource } from "./testing/in-memory-data-source.js";
import { ScriptedModel, callsTools, says, type ScriptedTurn } from "./testing/scripted-model.js";

const QUESTION = { role: "user" as const, content: "How much did I make this week?" };

function setup(turns: readonly ScriptedTurn[], overrides: Partial<RunAgentInput> = {}) {
  const model = new ScriptedModel(turns);
  const data = new InMemoryAgentDataSource(FIXTURE);
  const input: RunAgentInput = {
    model,
    toolbox: createToolbox(),
    context: { businessId: BUSINESS_A, now: FIXTURE_NOW, data },
    system: "You are a test bookkeeper.",
    messages: [QUESTION],
    ...overrides,
  };
  return { model, data, run: () => runAgent(input) };
}

/** The tool_result blocks the model was sent in request `index`. */
function toolResultsSentIn(model: ScriptedModel, index: number): ToolResultBlock[] {
  const last = model.requests[index]!.messages.at(-1)!;
  expect(last.role).toBe("user");
  return last.content as ToolResultBlock[];
}

describe("runAgent", () => {
  it("returns a direct answer without calling tools", async () => {
    const { model, run } = setup([says("Hello! Ask me about your sales.")]);
    const result = await run();

    expect(result).toMatchObject({ answer: "Hello! Ask me about your sales.", stopReason: "answered", steps: 1 });
    expect(result.toolCalls).toEqual([]);
    expect(model.requests).toHaveLength(1);
  });

  it("sends the system prompt, the toolbox's tools and the token cap", async () => {
    const { model, run } = setup([says("Hi")]);
    await run();
    expect(model.requests[0]).toMatchObject({
      system: "You are a test bookkeeper.",
      tools: createToolbox().definitions,
      maxTokens: 1_024,
      messages: [QUESTION],
    });
  });

  it("runs a tool, hands its output back, and returns the final answer", async () => {
    const { model, data, run } = setup([
      callsTools([{ id: "toolu_1", name: "get_revenue", input: { period: "this_week" } }], "Let me check."),
      says("You made GHS 330.00 this week."),
    ]);
    const result = await run();

    expect(result).toMatchObject({ answer: "You made GHS 330.00 this week.", stopReason: "answered", steps: 2 });
    expect(result.toolCalls).toHaveLength(1);
    const [call] = result.toolCalls;
    expect(call).toMatchObject({ id: "toolu_1", name: "get_revenue", input: { period: "this_week" } });
    expect(call!.result.ok).toBe(true);

    const [sent] = toolResultsSentIn(model, 1);
    expect(sent).toEqual({
      type: "tool_result",
      tool_use_id: "toolu_1",
      content: JSON.stringify(call!.result.ok && call!.result.output),
    });
    expect(data.calls).toEqual([{ method: "revenue", businessId: BUSINESS_A }]);
  });

  it("runs every tool asked for in one turn and answers each by id, in order", async () => {
    const { model, run } = setup([
      callsTools([
        { id: "toolu_a", name: "list_unpaid_invoices", input: {} },
        { id: "toolu_b", name: "get_revenue", input: { period: "today" } },
      ]),
      says("Done."),
    ]);
    const result = await run();

    expect(result.toolCalls.map((call) => call.id)).toEqual(["toolu_a", "toolu_b"]);
    expect(toolResultsSentIn(model, 1).map((block) => block.tool_use_id)).toEqual(["toolu_a", "toolu_b"]);
  });

  it("sends a failed tool call back as an error result and keeps going", async () => {
    const { model, run } = setup([
      callsTools([{ id: "toolu_1", name: "get_revenue", input: { period: "fortnight" } }]),
      says("Sorry, I could not work that out."),
    ]);
    const result = await run();

    expect(result.stopReason).toBe("answered");
    expect(result.toolCalls[0]!.result).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    const [sent] = toolResultsSentIn(model, 1);
    expect(sent!.is_error).toBe(true);
    expect(JSON.parse(sent!.content)).toMatchObject({ error: { code: "INVALID_INPUT" } });
  });

  it("tells the model about a tool that does not exist", async () => {
    const { model, run } = setup([callsTools([{ id: "toolu_1", name: "delete_books", input: {} }]), says("I can't.")]);
    await run();
    expect(JSON.parse(toolResultsSentIn(model, 1)[0]!.content)).toMatchObject({ error: { code: "UNKNOWN_TOOL" } });
  });

  it("always uses the server's business, whatever the model passes", async () => {
    const { data, run } = setup([
      callsTools([{ id: "toolu_1", name: "get_revenue", input: { period: "today", businessId: "fixture-business-b" } }]),
      says("Done."),
    ]);
    const result = await run();
    expect(result.toolCalls[0]!.result).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    expect(data.calls).toEqual([]);
  });

  it("stops with max_steps when the model keeps asking for tools", async () => {
    const again = (id: string) => callsTools([{ id, name: "get_revenue", input: { period: "today" } }], "Checking...");
    const { model, run } = setup([again("t1"), again("t2"), again("t3")], { limits: { maxSteps: 2 } });
    const result = await run();

    expect(result).toMatchObject({ stopReason: "max_steps", steps: 2, answer: "Checking..." });
    expect(model.requests).toHaveLength(2);
    expect(result.toolCalls).toHaveLength(2);
  });

  it("reports a reply cut off at the token cap", async () => {
    const { run } = setup([says("You made GHS", "max_tokens")]);
    expect(await run()).toMatchObject({ stopReason: "max_tokens", answer: "You made GHS" });
  });

  it("reports a refusal", async () => {
    const { run } = setup([says("", "refusal")]);
    expect(await run()).toMatchObject({ stopReason: "refused", answer: "" });
  });

  it("treats tool_use without any tool_use block as a finished answer", async () => {
    const { run } = setup([says("Nothing to look up.", "tool_use")]);
    expect(await run()).toMatchObject({ stopReason: "answered", steps: 1 });
  });

  it("adds up token usage across steps", async () => {
    const { run } = setup([callsTools([{ id: "t1", name: "get_revenue", input: { period: "today" } }]), says("Done.")]);
    expect((await run()).usage).toEqual({ inputTokens: 200, outputTokens: 40 });
  });

  it("drops block types it does not understand from the transcript", async () => {
    const { model, run } = setup([
      {
        content: [{ type: "thinking" }, { type: "tool_use", id: "t1", name: "get_revenue", input: { period: "today" } }],
        stopReason: "tool_use",
        usage: { inputTokens: 1, outputTokens: 1 },
      },
      says("Done."),
    ]);
    await run();
    expect(model.requests[1]!.messages[1]).toEqual({
      role: "assistant",
      content: [{ type: "tool_use", id: "t1", name: "get_revenue", input: { period: "today" } }],
    });
  });

  it("returns the full transcript, starting with the conversation it was given", async () => {
    const { run } = setup([callsTools([{ id: "t1", name: "get_revenue", input: { period: "today" } }]), says("Done.")]);
    const { transcript } = await run();
    expect(transcript.map((message) => message.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(transcript[0]).toBe(QUESTION);
  });

  it("passes model failures to the caller", async () => {
    const outage = new Error("overloaded");
    const { run } = setup([() => Promise.reject(outage)]);
    await expect(run()).rejects.toBe(outage);
  });

  it("refuses a conversation that does not end with the owner", async () => {
    const createMessage = vi.fn();
    const { run } = setup([], {
      model: { createMessage },
      messages: [QUESTION, { role: "assistant", content: "Already answered." }],
    });
    await expect(run()).rejects.toThrow(TypeError);
    expect(createMessage).not.toHaveBeenCalled();
  });

  it("refuses an empty conversation", async () => {
    const { run } = setup([], { messages: [] });
    await expect(run()).rejects.toThrow(/must end with the owner's message/);
  });
});
