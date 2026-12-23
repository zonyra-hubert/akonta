import { formatResultLine, parseRequestLine } from "./protocol.js";
import type { QuestionRunner } from "./run-question.js";

/**
 * Answers every request line in order, writing one result line for each before reading the next.
 * Blank lines are skipped. Questions run one at a time: the suite is small, and sequential runs
 * keep rate limits and logs simple.
 *
 * @returns how many results were written.
 */
export async function processLines(
  lines: AsyncIterable<string>,
  run: QuestionRunner,
  write: (line: string) => void | Promise<void>,
): Promise<number> {
  let written = 0;
  for await (const line of lines) {
    if (line.trim() === "") continue;
    const parsed = parseRequestLine(line);
    const result = parsed.ok ? await run(parsed.request) : parsed.result;
    await write(formatResultLine(result));
    written += 1;
  }
  return written;
}
