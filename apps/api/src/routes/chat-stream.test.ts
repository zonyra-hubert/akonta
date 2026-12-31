import { AgentAbortedError, AgentTimeoutError, ModelError } from "@akonta/agent";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FALLBACK_ANSWERS, createAnswerQuestion, type AnswerQuestion } from "../chat/answer-question.js";
import { FakeModel, fakeAgentData, reply, toolCall, type FakeTurn } from "../testing/agent.js";
import { createTestApi } from "../testing/app.js";
import { bearerFor } from "../testing/auth.js";
import { recordingReporter } from "../testing/reporter.js";
import type { ErrorReporter } from "../observability/error-reporter.js";

const PATH = "/v1/chat/stream";
const ASK = { messages: [{ role: "user", content: "How much did I make today?" }] };

afterEach(() => {
  vi.restoreAllMocks();
});

function apiWithAgent(turns: readonly FakeTurn[]) {
  const model = new FakeModel(turns);
  const books = fakeAgentData();
  const answerQuestion = createAnswerQuestion({ model, data: books.data, businessName: async () => "Ama's Kitchen" });
  return { ...createTestApi({ answerQuestion }), model, books };
}

function apiFailingWith(error: unknown, errorReporter?: ErrorReporter) {
  const answerQuestion: AnswerQuestion = async () => Promise.reject(error);
  return createTestApi({ answerQuestion, ...(errorReporter && { errorReporter }) });
}

async function ask(app: Parameters<typeof request>[0], user = "owner", body: object = ASK) {
  return request(app)
    .post(PATH)
    .set("Authorization", await bearerFor(user))
    .send(body);
}

/** The NDJSON body as a list of events. */
function events(text: string): Record<string, unknown>[] {
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("POST /v1/chat/stream", () => {
  it("streams each tool call as it starts and finishes, then the answer", async () => {
    const { app } = apiWithAgent([toolCall("t1", "get_revenue", { period: "today" }), reply("You made GHS 330.00 today.")]);
    const response = await ask(app);

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toMatch(/^application\/x-ndjson/);
    const [started, finished, answer, ...rest] = events(response.text);
    expect(started).toEqual({ type: "tool-call", id: "t1", name: "get_revenue", input: { period: "today" } });
    expect(finished).toMatchObject({ type: "tool-result", id: "t1", name: "get_revenue", ok: true });
    expect((finished as { output: { revenue: unknown } }).output.revenue).toEqual({ pesewas: 33_000, formatted: "GHS 330.00" });
    expect(answer).toMatchObject({
      type: "answer",
      answer: "You made GHS 330.00 today.",
      stopReason: "answered",
      steps: 2,
      toolCalls: [{ id: "t1", name: "get_revenue", ok: true }],
    });
    expect(rest).toEqual([]);
  });

  it("streams just the answer when no tools were needed", async () => {
    const { app } = apiWithAgent([reply("Hello! Ask me about your sales.")]);
    const response = await ask(app);
    expect(events(response.text)).toEqual([
      expect.objectContaining({ type: "answer", answer: "Hello! Ask me about your sales.", toolCalls: [] }),
    ]);
  });

  it("streams the fixed fallback, not a half-finished reply", async () => {
    const { app } = apiWithAgent([reply("You made GHS 3", "max_tokens")]);
    const [answer] = events((await ask(app)).text);
    expect(answer).toMatchObject({ type: "answer", stopReason: "max_tokens", answer: FALLBACK_ANSWERS.max_tokens });
  });

  it("streams only the corrected answer, never the draft that failed the check", async () => {
    const { app } = apiWithAgent([
      toolCall("t1", "get_revenue", { period: "today" }),
      reply("You made GHS 9,999.00 today."),
      reply("You made GHS 330.00 today."),
    ]);
    const response = await ask(app);
    expect(events(response.text).map((event) => event.type)).toEqual(["tool-call", "tool-result", "answer"]);
    expect(events(response.text).at(-1)).toMatchObject({ answer: "You made GHS 330.00 today.", stopReason: "answered" });
    expect(response.text).not.toContain("9,999");
  });

  it("streams the fixed explanation when the correction fails too", async () => {
    const { app } = apiWithAgent([reply("GHS 9,999.00"), reply("GHS 9,999.00")]);
    const response = await ask(app);
    expect(events(response.text)).toEqual([
      expect.objectContaining({ type: "answer", stopReason: "ungrounded", answer: FALLBACK_ANSWERS.ungrounded }),
    ]);
    expect(response.text).not.toContain("9,999");
  });

  it("only ever reads the caller's own business", async () => {
    const { app, books } = apiWithAgent([
      toolCall("t1", "get_revenue", { period: "today" }),
      reply("Done."),
      toolCall("t2", "get_revenue", { period: "today" }),
      reply("Done."),
    ]);
    await ask(app, "owner");
    await ask(app, "rival");
    expect(books.businessesAsked).toEqual(["biz_1", "biz_2"]);
  });

  it("answers problems found before streaming with ordinary JSON errors", async () => {
    const { app, model } = apiWithAgent([]);
    expect((await request(app).post(PATH).send(ASK)).status).toBe(401);
    expect((await ask(app, "newcomer")).status).toBe(403);

    const invalid = await ask(app, "owner", { messages: [] });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe("VALIDATION_FAILED");
    expect(model.requests).toHaveLength(0);
  });

  it("still answers 400 MALFORMED_BODY for a body that is not JSON", async () => {
    const { app } = apiWithAgent([]);
    const response = await request(app)
      .post(PATH)
      .set("Authorization", await bearerFor("owner"))
      .set("Content-Type", "application/json")
      .send("{not json");
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("MALFORMED_BODY");
  });

  it("answers 503 CHAT_UNAVAILABLE when chat is not configured", async () => {
    const response = await ask(createTestApi().app);
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("CHAT_UNAVAILABLE");
  });

  it.each([
    [new AgentTimeoutError("run", 45_000), "CHAT_TIMEOUT"],
    [new ModelError("RATE_LIMITED", "Anthropic API said slow down"), "CHAT_RATE_LIMITED"],
    [new ModelError("UNAVAILABLE", "Anthropic API overloaded"), "CHAT_UNAVAILABLE"],
    [new ModelError("REJECTED", "Anthropic API rejected"), "CHAT_FAILED"],
    [new Error("connection string leaked"), "INTERNAL_ERROR"],
  ])("ends with an error event for %s", async (error, code) => {
    const response = await ask(apiFailingWith(error).app);

    expect(response.status).toBe(200);
    const streamed = events(response.text);
    expect(streamed).toEqual([{ type: "error", error: { code, message: expect.any(String) } }]);
    expect(response.text).not.toMatch(/Anthropic API|connection string/);
  });

  it("reports only unexpected failures, tagged with the request and business", async () => {
    const reporter = recordingReporter();
    await ask(apiFailingWith(new ModelError("UNAVAILABLE", "overloaded"), reporter).app);
    expect(reporter.reports).toEqual([]);

    const error = new Error("tool exploded");
    const response = await ask(apiFailingWith(error, reporter).app);

    expect(reporter.reports).toEqual([
      { error, context: { requestId: response.get("X-Request-Id"), businessId: "biz_1" } },
    ]);
  });

  it("keeps the tool events it already sent when the run fails afterwards", async () => {
    const { app } = apiWithAgent([
      toolCall("t1", "get_revenue", { period: "today" }),
      async () => Promise.reject(new ModelError("UNAVAILABLE", "overloaded")),
    ]);
    const streamed = events((await ask(app)).text);
    expect(streamed.map((event) => event.type)).toEqual(["tool-call", "tool-result", "error"]);
  });

  it("cancels the run and sends nothing more when the client disconnects", async () => {
    let runSignal: AbortSignal | undefined;
    let markStarted: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const answerQuestion: AnswerQuestion = (_businessId, _input, options) =>
      new Promise((_, reject) => {
        runSignal = options?.signal;
        options?.onProgress?.({ type: "tool-call", id: "t1", name: "get_revenue", input: {} });
        markStarted();
        runSignal?.addEventListener("abort", () => reject(new AgentAbortedError()), { once: true });
      });
    const { app } = createTestApi({ answerQuestion });
    const server = app.listen(0);
    await once(server, "listening");
    try {
      const { port } = server.address() as AddressInfo;
      const client = new AbortController();
      const response = await fetch(`http://127.0.0.1:${port}${PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: await bearerFor("owner") },
        body: JSON.stringify(ASK),
        signal: client.signal,
      });
      expect(response.status).toBe(200);

      await started;
      client.abort();
      await vi.waitFor(() => expect(runSignal?.aborted).toBe(true));
    } finally {
      server.close();
    }
  });
});
