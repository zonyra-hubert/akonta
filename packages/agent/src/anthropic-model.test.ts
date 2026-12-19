import Anthropic, { APIConnectionError, APIError, APIUserAbortError } from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { ModelError, createAnthropicModel, isModelError, toModelError, type AnthropicMessages } from "./anthropic-model.js";
import type { ModelRequest } from "./model.js";
import { AgentTimeoutError } from "./timeouts.js";
import { createToolbox } from "./toolbox.js";

const REQUEST: ModelRequest = {
  system: "You are a test bookkeeper.",
  messages: [
    { role: "user", content: "How much today?" },
    { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "get_revenue", input: { period: "today" } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "{}" }] },
  ],
  tools: createToolbox().definitions,
  maxTokens: 512,
};

function message(overrides: Partial<Anthropic.Message> = {}): Anthropic.Message {
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-test",
    content: [{ type: "text", text: "GHS 10.00 today.", citations: null }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 120, output_tokens: 8 } as Anthropic.Usage,
    ...overrides,
  } as Anthropic.Message;
}

function fakeMessages(reply: () => Promise<Anthropic.Message>) {
  const create = vi.fn<AnthropicMessages["create"]>(reply);
  return { create };
}

const signal = () => new AbortController().signal;

describe("createAnthropicModel", () => {
  it("accepts the real SDK's messages resource", () => {
    const messages: AnthropicMessages = new Anthropic({ apiKey: "sk-ant-test" }).messages;
    expect(createAnthropicModel({ messages, model: "claude-test" })).toHaveProperty("createMessage");
  });

  it("sends the model, token cap, system prompt, conversation and tools", async () => {
    const messages = fakeMessages(async () => message());
    const callSignal = signal();
    await createAnthropicModel({ messages, model: "claude-test" }).createMessage(REQUEST, { signal: callSignal });

    expect(messages.create).toHaveBeenCalledWith(
      {
        model: "claude-test",
        max_tokens: 512,
        system: REQUEST.system,
        messages: REQUEST.messages,
        tools: REQUEST.tools,
      },
      { signal: callSignal },
    );
  });

  it("returns the content, stop reason and token usage", async () => {
    const toolUse = { type: "tool_use" as const, id: "t2", name: "find_payment", input: { payer: "Kofi" } };
    const messages = fakeMessages(async () => message({ content: [toolUse] as Anthropic.ContentBlock[], stop_reason: "tool_use" }));
    const response = await createAnthropicModel({ messages, model: "claude-test" }).createMessage(REQUEST, {
      signal: signal(),
    });

    expect(response).toEqual({
      content: [toolUse],
      stopReason: "tool_use",
      usage: { inputTokens: 120, outputTokens: 8 },
    });
  });

  it("maps SDK errors to ModelError", async () => {
    const messages = fakeMessages(async () => {
      throw APIError.generate(429, { type: "error", error: { type: "rate_limit_error" } }, "slow down", new Headers());
    });
    const call = createAnthropicModel({ messages, model: "claude-test" }).createMessage(REQUEST, { signal: signal() });
    await expect(call).rejects.toMatchObject({ name: "ModelError", code: "RATE_LIMITED", status: 429 });
  });

  it("rethrows the loop's reason when the loop aborted the call", async () => {
    const controller = new AbortController();
    const timeout = new AgentTimeoutError("model", 1_000);
    const messages = fakeMessages(async () => {
      controller.abort(timeout);
      throw new APIUserAbortError();
    });
    const call = createAnthropicModel({ messages, model: "claude-test" }).createMessage(REQUEST, {
      signal: controller.signal,
    });
    await expect(call).rejects.toBe(timeout);
  });
});

describe("toModelError", () => {
  const apiError = (status: number) => APIError.generate(status, undefined, "failed", new Headers());

  it.each([
    [429, "RATE_LIMITED"],
    [401, "MISCONFIGURED"],
    [403, "MISCONFIGURED"],
    [404, "MISCONFIGURED"],
    [500, "UNAVAILABLE"],
    [529, "UNAVAILABLE"],
    [400, "REJECTED"],
    [413, "REJECTED"],
  ] as const)("maps HTTP %i to %s", (status, code) => {
    const mapped = toModelError(apiError(status));
    expect(mapped).toBeInstanceOf(ModelError);
    expect(mapped).toMatchObject({ code, status });
  });

  it("keeps the SDK error as the cause", () => {
    const original = apiError(500);
    expect((toModelError(original) as ModelError).cause).toBe(original);
  });

  it("treats a connection failure as UNAVAILABLE", () => {
    expect(toModelError(new APIConnectionError({ message: "ECONNRESET" }))).toMatchObject({
      code: "UNAVAILABLE",
      status: undefined,
    });
  });

  it("passes through errors it does not recognise", () => {
    const bug = new TypeError("bug");
    expect(toModelError(bug)).toBe(bug);
  });
});

describe("isModelError", () => {
  it("recognises only ModelError", () => {
    expect(isModelError(new ModelError("UNAVAILABLE", "down"))).toBe(true);
    expect(isModelError(new Error("down"))).toBe(false);
  });
});
