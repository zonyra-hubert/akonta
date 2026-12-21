import { afterEach, describe, expect, it, vi } from "vitest";
import { runAgent, type AgentEvent, type RunAgentInput } from "./agent-loop.js";
import type { ToolResultBlock } from "./model.js";
import { AgentAbortedError, AgentTimeoutError } from "./timeouts.js";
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

describe("runAgent guardrail", () => {
  const askToday = callsTools([{ id: "t1", name: "get_revenue", input: { period: "today" } }]);
  /** No second chances, so the first answer decides. */
  const strict = { limits: { maxCorrections: 0 } };

  it("withholds an answer with a figure no tool returned", async () => {
    const { run } = setup([askToday, says("You made GHS 3,000.00 today, up 20%.")], strict);
    const result = await run();

    expect(result).toMatchObject({ stopReason: "ungrounded", answer: "", unsupportedFigures: ["GHS 3,000.00", "20%"] });
    expect(result.toolCalls).toHaveLength(1);
  });

  it("reports no unsupported figures for an answer that passes", async () => {
    const { run } = setup([askToday, says("You made GHS 30.00 today.")]);
    expect(await run()).toMatchObject({ stopReason: "answered", unsupportedFigures: [], corrections: 0 });
  });

  it("withholds a figure stated without calling any tool", async () => {
    const { run } = setup([says("You made GHS 30.00 today.")], strict);
    expect(await run()).toMatchObject({ stopReason: "ungrounded", answer: "" });
  });

  it("does not trust a figure from an earlier turn, which the client could have written", async () => {
    const { run } = setup([says("As I said, GHS 9,000.00.")], {
      ...strict,
      messages: [QUESTION, { role: "assistant", content: "You made GHS 9,000.00." }, { role: "user", content: "Say it again?" }],
    });
    expect(await run()).toMatchObject({ stopReason: "ungrounded", unsupportedFigures: ["GHS 9,000.00"] });
  });

  it("does not trust figures from a failed call", async () => {
    const { run } = setup(
      [callsTools([{ id: "t1", name: "find_payment", input: { limit: 500 } }]), says("I looked through 500 payments.")],
      strict,
    );
    expect((await run()).stopReason).toBe("ungrounded");
  });

  it("lets the answer deny a figure from the owner's question once it has checked", async () => {
    const { run } = setup(
      [callsTools([{ id: "t1", name: "find_payment", input: { amount_ghs: 750 } }]), says("There is no payment of GHS 750.00.")],
      { messages: [{ role: "user", content: [{ type: "text", text: "Did anyone pay 750?" }] }] },
    );
    expect(await run()).toMatchObject({ stopReason: "answered", answer: "There is no payment of GHS 750.00." });
  });

  it("lets the answer repeat a name the server vouches for, but not its digits alone", async () => {
    const names = ["Shop  24"];
    expect((await setup([says("Hello, Shop 24!")], { ...strict, names }).run()).stopReason).toBe("answered");
    expect((await setup([says("You made 24 sales.")], { ...strict, names }).run()).stopReason).toBe("ungrounded");
    expect((await setup([says("Hello, Shop 24!")], strict).run()).stopReason).toBe("ungrounded");
  });

  it("leaves refusals and cut-off replies to their own stop reasons", async () => {
    expect((await setup([says("GHS 9", "max_tokens")]).run()).stopReason).toBe("max_tokens");
    expect((await setup([says("Not GHS 9", "refusal")]).run()).stopReason).toBe("refused");
  });
});

describe("runAgent corrections", () => {
  const askToday = (id = "t1") => callsTools([{ id, name: "get_revenue", input: { period: "today" } }]);

  it("sends a failed answer back once, naming the figures, and returns the rewrite", async () => {
    const { model, run } = setup([askToday(), says("You made GHS 300.00 today."), says("You made GHS 30.00 today.")]);
    const result = await run();

    expect(result).toMatchObject({ stopReason: "answered", answer: "You made GHS 30.00 today.", steps: 3, corrections: 1 });
    expect(result.unsupportedFigures).toEqual([]);
    const [failed, correction] = model.requests[2]!.messages.slice(-2);
    expect(failed).toMatchObject({ role: "assistant", content: [{ text: "You made GHS 300.00 today." }] });
    expect(correction).toMatchObject({ role: "user", content: expect.stringContaining("GHS 300.00") });
  });

  it("lets the model look the figure up instead", async () => {
    const { run } = setup([says("You made GHS 30.00 today."), askToday(), says("You made GHS 30.00 today.")]);
    expect(await run()).toMatchObject({ stopReason: "answered", steps: 3, corrections: 1, toolCalls: [{ id: "t1" }] });
  });

  it("withholds the answer when the rewrite is no better", async () => {
    const { model, run } = setup([askToday(), says("GHS 300.00."), says("Sorry, GHS 301.00."), says("unreached")]);
    expect(await run()).toMatchObject({
      stopReason: "ungrounded",
      answer: "",
      unsupportedFigures: ["GHS 301.00"],
      corrections: 1,
    });
    expect(model.requests).toHaveLength(3);
  });

  it("does not let the correction itself vouch for the figure", async () => {
    const { run } = setup([askToday(), says("GHS 300.00."), says("It is not GHS 300.00.")]);
    expect((await run()).stopReason).toBe("ungrounded");
  });

  it("never goes past maxSteps to correct an answer", async () => {
    const { model, run } = setup([askToday(), says("GHS 300.00."), says("unreached")], { limits: { maxSteps: 2 } });
    expect(await run()).toMatchObject({ stopReason: "ungrounded", steps: 2, corrections: 0 });
    expect(model.requests).toHaveLength(2);
  });

  it("does not correct a reply that also left a tool request hanging", async () => {
    const reply = { ...callsTools([{ id: "t1", name: "get_revenue", input: { period: "today" } }], "GHS 300.00."), stopReason: "end_turn" };
    expect(await setup([reply]).run()).toMatchObject({ stopReason: "ungrounded", corrections: 0 });
  });
});

describe("runAgent limits", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A model call that only ends when its signal aborts, like a real HTTP request. */
  const hangsUntilAborted: ScriptedTurn = (_request, signal) =>
    new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));

  /** A toolbox whose tools never return. */
  function slowToolbox() {
    return { ...createToolbox(), run: () => new Promise<never>(() => {}) };
  }

  it("cancels a model call that takes longer than modelTimeoutMs", async () => {
    vi.useFakeTimers();
    let cancelled: AbortSignal | undefined;
    const { run } = setup(
      [
        (request, signal) => {
          cancelled = signal;
          return hangsUntilAborted(request, signal);
        },
      ],
      { limits: { modelTimeoutMs: 1_000 } },
    );
    const result = run();
    vi.advanceTimersByTime(1_000);

    await expect(result).rejects.toEqual(new AgentTimeoutError("model", 1_000));
    expect(cancelled?.aborted).toBe(true);
  });

  it("gives up when the whole run takes longer than timeoutMs", async () => {
    vi.useFakeTimers();
    const slowAnswer: ScriptedTurn = (request, signal) =>
      new Promise((resolve, reject) => {
        void request;
        const reply = callsTools([{ id: "t", name: "get_revenue", input: { period: "today" } }]);
        const timer = setTimeout(() => resolve(reply), 600);
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(signal.reason);
          },
          { once: true },
        );
      });
    const { run } = setup([slowAnswer, slowAnswer, slowAnswer], { limits: { timeoutMs: 1_000, modelTimeoutMs: 800 } });
    // Expect before advancing, so the rejection always has a handler when it happens.
    const timedOut = expect(run()).rejects.toEqual(new AgentTimeoutError("run", 1_000));
    await vi.advanceTimersByTimeAsync(1_000);
    await timedOut;
  });

  it("stops when the caller aborts", async () => {
    const caller = new AbortController();
    const { run } = setup([hangsUntilAborted], { signal: caller.signal });
    const result = run();
    caller.abort();
    await expect(result).rejects.toBeInstanceOf(AgentAbortedError);
  });

  it("does not call the model if the caller already gave up", async () => {
    const caller = new AbortController();
    caller.abort();
    const { model, run } = setup([says("Hi")], { signal: caller.signal });
    await expect(run()).rejects.toBeInstanceOf(AgentAbortedError);
    expect(model.requests).toHaveLength(0);
  });

  it("turns a slow tool into a TOOL_TIMEOUT result the model can explain", async () => {
    vi.useFakeTimers();
    const { model, run } = setup(
      [callsTools([{ id: "t1", name: "get_revenue", input: { period: "today" } }]), says("I could not check just now.")],
      { toolbox: slowToolbox(), limits: { toolTimeoutMs: 2_000 } },
    );
    const result = run();
    await vi.advanceTimersByTimeAsync(2_000);
    const done = await result;

    expect(done).toMatchObject({ stopReason: "answered", answer: "I could not check just now." });
    expect(done.toolCalls[0]!.result).toMatchObject({ ok: false, error: { code: "TOOL_TIMEOUT" } });
    const [sent] = toolResultsSentIn(model, 1);
    expect(sent!.is_error).toBe(true);
    expect(JSON.parse(sent!.content).error.message).toMatch(/do not guess/);
  });

  it("ends the run, rather than reporting a tool timeout, when the run's own time runs out during a tool", async () => {
    vi.useFakeTimers();
    const { run } = setup([callsTools([{ id: "t1", name: "get_revenue", input: { period: "today" } }])], {
      toolbox: slowToolbox(),
      limits: { timeoutMs: 1_000, toolTimeoutMs: 5_000 },
    });
    const timedOut = expect(run()).rejects.toEqual(new AgentTimeoutError("run", 1_000));
    await vi.advanceTimersByTimeAsync(1_000);
    await timedOut;
  });

  it("leaves no timers behind once the run is over", async () => {
    vi.useFakeTimers();
    const { run } = setup([callsTools([{ id: "t1", name: "get_revenue", input: { period: "today" } }]), says("Done.")]);
    await run();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("runAgent events", () => {
  function recordEvents() {
    const events: AgentEvent[] = [];
    return { events, onEvent: (event: AgentEvent) => void events.push(event) };
  }

  it("reports nothing for a direct answer", async () => {
    const { events, onEvent } = recordEvents();
    await setup([says("Hello!")], { onEvent }).run();
    expect(events).toEqual([]);
  });

  it("reports each tool call starting and then finishing with the call the result holds", async () => {
    const { events, onEvent } = recordEvents();
    const result = await setup(
      [callsTools([{ id: "toolu_1", name: "get_revenue", input: { period: "today" } }]), says("GHS 30.00.")],
      { onEvent },
    ).run();

    expect(events).toEqual([
      { type: "tool_call_started", id: "toolu_1", name: "get_revenue", input: { period: "today" } },
      { type: "tool_call_finished", call: result.toolCalls[0] },
    ]);
  });

  it("announces every tool in a turn before any of them finishes", async () => {
    const { events, onEvent } = recordEvents();
    await setup(
      [
        callsTools([
          { id: "toolu_a", name: "list_unpaid_invoices", input: {} },
          { id: "toolu_b", name: "get_revenue", input: { period: "today" } },
        ]),
        says("Done."),
      ],
      { onEvent },
    ).run();

    expect(events.map((event) => event.type)).toEqual([
      "tool_call_started",
      "tool_call_started",
      "tool_call_finished",
      "tool_call_finished",
    ]);
    const finishedIds = events.flatMap((event) => (event.type === "tool_call_finished" ? [event.call.id] : []));
    expect(finishedIds.sort()).toEqual(["toolu_a", "toolu_b"]);
  });

  it("reports failed tool calls as finished, with the error", async () => {
    const { events, onEvent } = recordEvents();
    await setup([callsTools([{ id: "toolu_x", name: "delete_everything", input: {} }]), says("I can't do that.")], {
      onEvent,
    }).run();

    const finished = events.at(-1);
    expect(finished).toMatchObject({ type: "tool_call_finished", call: { id: "toolu_x", result: { ok: false } } });
  });

  it("keeps steps in order across a multi-step run", async () => {
    const { events, onEvent } = recordEvents();
    await setup(
      [
        callsTools([{ id: "toolu_1", name: "get_revenue", input: { period: "today" } }]),
        callsTools([{ id: "toolu_2", name: "list_unpaid_invoices", input: {} }]),
        says("Done."),
      ],
      { onEvent },
    ).run();

    expect(events.map((event) => (event.type === "tool_call_started" ? `start:${event.id}` : `end:${event.call.id}`))).toEqual([
      "start:toolu_1",
      "end:toolu_1",
      "start:toolu_2",
      "end:toolu_2",
    ]);
  });

  it("still answers when the listener throws", async () => {
    const onEvent = vi.fn(() => {
      throw new Error("socket closed");
    });
    const result = await setup(
      [callsTools([{ id: "toolu_1", name: "get_revenue", input: { period: "today" } }]), says("GHS 30.00.")],
      { onEvent },
    ).run();

    expect(result).toMatchObject({ stopReason: "answered", answer: "GHS 30.00." });
    expect(onEvent).toHaveBeenCalledTimes(2);
  });

  it("reports a slow tool finishing with TOOL_TIMEOUT", async () => {
    vi.useFakeTimers();
    try {
      const { events, onEvent } = recordEvents();
      const result = setup(
        [callsTools([{ id: "t1", name: "get_revenue", input: { period: "today" } }]), says("I could not check.")],
        {
          toolbox: { ...createToolbox(), run: () => new Promise<never>(() => {}) },
          limits: { toolTimeoutMs: 1_000 },
          onEvent,
        },
      ).run();
      await vi.advanceTimersByTimeAsync(1_000);
      await result;

      expect(events.at(-1)).toMatchObject({
        type: "tool_call_finished",
        call: { id: "t1", result: { ok: false, error: { code: "TOOL_TIMEOUT" } } },
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
