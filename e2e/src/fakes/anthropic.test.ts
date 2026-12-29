import {
  createAnthropicModel,
  createToolbox,
  runAgent,
  type AgentDataSource,
  type AgentRunResult,
} from "@akonta/agent";
import Anthropic from "@anthropic-ai/sdk";
import { afterEach, describe, expect, it } from "vitest";
import {
  TOOL_FAILED_ANSWER,
  UNSCRIPTED_ANSWER,
  startFakeAnthropic,
  type RunningFakeAnthropic,
  type ScriptedTurn,
} from "./anthropic.js";

// The real SDK, the production model adapter, agent loop, tools and guardrail, with only the
// model swapped for the script: the same path the API takes in the browser journey.

const API_KEY = "sk-ant-e2e-placeholder";
const BUSINESS_ID = "biz_e2e";

const revenueToday = (answer: (output: any) => string): ScriptedTurn => ({
  question: /make today/i,
  tool: { name: "get_revenue", input: { period: "today" } },
  answer,
});

const quoteRevenue = revenueToday((output) => `You made ${output.revenue.formatted} today.`);

let fake: RunningFakeAnthropic | undefined;

afterEach(async () => {
  await fake?.close();
  fake = undefined;
});

/** Books that only know today's revenue; every other read is a test bug. */
function books(revenue: () => Promise<number>): AgentDataSource {
  const unexpected = () => Promise.reject(new Error("Not part of this test"));
  return {
    revenue,
    listUnpaidInvoices: unexpected,
    findPayments: unexpected,
    findCustomers: unexpected,
    findInvoice: unexpected,
  } as unknown as AgentDataSource;
}

async function ask(
  question: string,
  options: { script?: ScriptedTurn[]; revenue?: () => Promise<number> } = {},
): Promise<AgentRunResult> {
  fake = await startFakeAnthropic({ script: options.script ?? [quoteRevenue] });
  const anthropic = new Anthropic({ apiKey: API_KEY, baseURL: fake.url, maxRetries: 0 });
  return runAgent({
    model: createAnthropicModel({ messages: anthropic.messages, model: "claude-e2e" }),
    toolbox: createToolbox(),
    context: {
      businessId: BUSINESS_ID,
      now: new Date("2026-12-29T12:00:00Z"),
      data: books(options.revenue ?? (() => Promise.resolve(15_000))),
    },
    system: "You are a test.",
    messages: [{ role: "user", content: question }],
  });
}

describe("the fake Anthropic API behind the real agent", () => {
  it("calls the scripted tool, then answers from its result", async () => {
    const result = await ask("How much did I make today?");

    expect(result).toMatchObject({ answer: "You made GHS 150.00 today.", stopReason: "answered", corrections: 0 });
    expect(result.toolCalls).toEqual([
      expect.objectContaining({ name: "get_revenue", input: { period: "today" }, result: expect.objectContaining({ ok: true }) }),
    ]);
    const requests = fake!.anthropic.requests();
    expect(requests).toHaveLength(2);
    expect(requests[0]).toMatchObject({ model: "claude-e2e", tools: expect.arrayContaining([expect.objectContaining({ name: "get_revenue" })]) });
    expect(requests[1]!.messages.at(-1)?.content).toEqual([expect.objectContaining({ type: "tool_result" })]);
  });

  it("words the answer from what the books say, not from the script", async () => {
    const result = await ask("How much did I make today?", { revenue: () => Promise.resolve(123_456) });
    expect(result.answer).toBe("You made GHS 1,234.56 today.");
  });

  it("backs down when the guardrail rejects a figure the tool never returned", async () => {
    const result = await ask("How much did I make today?", { script: [revenueToday(() => "You made GHS 999.00 today.")] });

    expect(result).toMatchObject({ answer: UNSCRIPTED_ANSWER, stopReason: "answered", corrections: 1 });
    expect(fake!.anthropic.requests()).toHaveLength(3);
  });

  it("answers an unscripted question without figures or tools", async () => {
    const result = await ask("What is the capital of Ghana?");
    expect(result).toMatchObject({ answer: UNSCRIPTED_ANSWER, stopReason: "answered", toolCalls: [] });
  });

  it("apologises when the tool fails", async () => {
    const result = await ask("How much did I make today?", { revenue: () => Promise.reject(new Error("database down")) });
    expect(result.answer).toBe(TOOL_FAILED_ANSWER);
    expect(result.toolCalls[0]?.result.ok).toBe(false);
  });
});

describe("request validation", () => {
  async function post(body: unknown, headers: Record<string, string> = {}) {
    fake ??= await startFakeAnthropic({ script: [] });
    return fetch(`${fake.url}/v1/messages`, {
      method: "POST",
      headers: { "x-api-key": API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  }

  it("refuses requests the Messages API would refuse", async () => {
    const valid = { model: "m", max_tokens: 10, messages: [{ role: "user", content: "hi" }] };
    for (const body of [
      { ...valid, model: "" },
      { ...valid, max_tokens: 0 },
      { ...valid, messages: [] },
      { ...valid, messages: [{ role: "assistant", content: "hi" }] },
      { ...valid, messages: [{ role: "system", content: "hi" }] },
    ]) {
      const response = await post(body);
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toMatchObject({ type: "error", error: { type: "invalid_request_error" } });
    }
    expect((await post(valid, { "anthropic-version": "" })).status).toBe(400);
    expect((await post(valid, { "x-api-key": "" })).status).toBe(401);
    expect(fake!.anthropic.requests()).toEqual([]);
  });

  it("serves nothing but /v1/messages", async () => {
    fake = await startFakeAnthropic({ script: [] });
    expect((await fetch(`${fake.url}/v1/complete`, { method: "POST" })).status).toBe(404);
  });
});
