import { describe, expect, it } from "vitest";
import { processLines } from "./process-lines.js";
import type { QuestionRunner } from "./run-question.js";

async function* linesOf(...lines: string[]) {
  yield* lines;
}

describe("processLines", () => {
  it("answers each request in order, one result line each, skipping blank lines", async () => {
    const asked: string[] = [];
    const run: QuestionRunner = async ({ id, question }) => {
      asked.push(question);
      return { id, ok: false, error: { code: "internal", message: question.toUpperCase() }, durationMs: 1 };
    };
    const out: string[] = [];

    const written = await processLines(
      linesOf('{"id":"a","question":"first"}', "", "   ", '{"id":"b","question":"second"}'),
      run,
      (line) => void out.push(line),
    );

    expect(written).toBe(2);
    expect(asked).toEqual(["first", "second"]);
    expect(out.map((line) => JSON.parse(line).id)).toEqual(["a", "b"]);
  });

  it("answers a broken line with an invalid_request result without running the agent", async () => {
    let runs = 0;
    const run: QuestionRunner = async () => {
      runs += 1;
      throw new Error("should not run");
    };
    const out: string[] = [];
    await processLines(linesOf("{oops"), run, (line) => void out.push(line));
    expect(runs).toBe(0);
    expect(JSON.parse(out[0]!)).toMatchObject({ id: null, ok: false, error: { code: "invalid_request" } });
  });

  it("waits for each write before reading the next line", async () => {
    const events: string[] = [];
    const run: QuestionRunner = async ({ id }) => {
      events.push(`run ${id}`);
      return { id, ok: false, error: { code: "internal", message: "" }, durationMs: 0 };
    };
    await processLines(linesOf('{"id":"a","question":"q"}', '{"id":"b","question":"q"}'), run, async (line) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      events.push(`wrote ${JSON.parse(line).id}`);
    });
    expect(events).toEqual(["run a", "wrote a", "run b", "wrote b"]);
  });
});
