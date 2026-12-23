import {
  AgentTimeoutError,
  ModelError,
  type ModelClient,
  type ModelRequest,
  type ModelResponse,
} from "@akonta/agent";
import { describe, expect, it } from "vitest";
import { parseBooks } from "./books.js";
import { createQuestionRunner } from "./run-question.js";

const books = parseBooks({
  now: "2026-12-18T14:30:00.000Z",
  business: { id: "biz", name: "Adwoa's Kitchen" },
  customers: [],
  invoices: [],
  payments: [],
  revenue: [
    { businessId: "biz", occurredAt: "2026-12-18T09:00:00.000Z", pesewas: 11_500, description: "Cash sale" },
    { businessId: "other", occurredAt: "2026-12-18T09:00:00.000Z", pesewas: 77_700, description: "Cash sale" },
  ],
});

const USAGE = { inputTokens: 10, outputTokens: 5 };
const says = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stopReason: "end_turn", usage: USAGE });
const callsTool = (name: string, input: unknown): ModelResponse => ({
  content: [{ type: "tool_use", id: `call_${name}`, name, input }],
  stopReason: "tool_use",
  usage: USAGE,
});

/** Plays back replies in order and keeps what it was asked. */
function scripted(...turns: (ModelResponse | Error)[]): ModelClient & { requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  return {
    requests,
    async createMessage(request) {
      requests.push({ ...request, messages: [...request.messages] });
      const turn = turns.shift();
      if (turn === undefined) throw new Error("out of turns");
      if (turn instanceof Error) throw turn;
      return turn;
    },
  };
}

let tick = 0;
const clock = () => (tick += 50);

describe("createQuestionRunner", () => {
  it("answers from the books with the real tools, pinned to the books' moment", async () => {
    const model = scripted(callsTool("get_revenue", { period: "today" }), says("You made GHS 115.00 today."));
    const run = createQuestionRunner({ model, books, clock });

    const result = await run({ id: "revenue-today", question: "How much did I make today?" });

    expect(result).toEqual({
      id: "revenue-today",
      ok: true,
      answer: "You made GHS 115.00 today.",
      stopReason: "answered",
      steps: 2,
      corrections: 0,
      unsupportedFigures: [],
      toolCalls: [
        {
          name: "get_revenue",
          input: { period: "today" },
          ok: true,
          output: expect.objectContaining({ first_day: "2026-12-18", revenue: { pesewas: 11_500, formatted: "GHS 115.00" } }),
        },
      ],
      usage: { inputTokens: 20, outputTokens: 10 },
      durationMs: 50,
    });
  });

  it("uses the production system prompt with the business's name and the read-only tools", async () => {
    const model = scripted(says("Hello."));
    await createQuestionRunner({ model, books })({ id: "x", question: "Hi" });

    const [request] = model.requests;
    expect(request?.system).toContain("Adwoa's Kitchen");
    expect(request?.system).toContain("Today is Friday 2026-12-18");
    expect(request?.tools.map((tool) => tool.name)).toEqual(["get_revenue", "list_unpaid_invoices", "find_payment"]);
    expect(request?.messages).toEqual([{ role: "user", content: "Hi" }]);
  });

  it("reports a made-up figure the guardrail withheld, with an empty answer", async () => {
    const model = scripted(
      callsTool("get_revenue", { period: "today" }),
      says("You made GHS 120.00 today."),
      says("You made GHS 130.00 today."),
    );
    const result = await createQuestionRunner({ model, books })({ id: "x", question: "Today?" });
    expect(result).toMatchObject({ ok: true, answer: "", stopReason: "ungrounded", corrections: 1 });
    expect(result.ok && result.unsupportedFigures).toEqual(["GHS 130.00"]);
  });

  it("reports a tool error as a failed call, not a failed run", async () => {
    const model = scripted(callsTool("get_revenue", { period: "fortnight" }), says("I could not check."));
    const result = await createQuestionRunner({ model, books })({ id: "x", question: "?" });
    expect(result).toMatchObject({
      ok: true,
      toolCalls: [{ name: "get_revenue", ok: false, error: { code: "INVALID_INPUT" } }],
    });
  });

  it("turns model failures, timeouts and bugs into error results instead of throwing", async () => {
    const errors: string[] = [];
    const onError = (_: unknown, context: string) => errors.push(context);
    const run = (failure: Error) =>
      createQuestionRunner({ model: scripted(failure), books, onError })({ id: "q", question: "?" });

    expect(await run(new ModelError("MISCONFIGURED", "invalid x-api-key", 401))).toMatchObject({
      id: "q",
      ok: false,
      error: { code: "model_error", message: "MISCONFIGURED: invalid x-api-key" },
    });
    expect(await run(new AgentTimeoutError("run", 1000))).toMatchObject({ ok: false, error: { code: "timeout" } });
    expect(await run(new TypeError("boom"))).toMatchObject({ ok: false, error: { code: "internal", message: "boom" } });
    expect(errors).toEqual(["question q"]);
  });
});
