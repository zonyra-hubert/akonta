#!/usr/bin/env node
import Anthropic from "@anthropic-ai/sdk";
import { createAnthropicModel } from "@akonta/agent";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { InvalidBooksError, loadBooks } from "./books.js";
import { RunnerConfigError, loadRunnerConfig } from "./config.js";
import { processLines } from "./process-lines.js";
import { createQuestionRunner } from "./run-question.js";

/**
 * akonta-eval-runner: reads eval requests as JSON Lines on stdin and writes one result per line on
 * stdout. Everything else (progress, errors) goes to stderr, so stdout stays machine-readable.
 *
 * Exit codes: 0 when every line got a result (even an error result), 2 for bad configuration or
 * books, 1 for anything unexpected.
 */
async function main(): Promise<number> {
  const config = loadRunnerConfig(process.argv.slice(2), process.env);
  const books = await loadBooks(config.booksPath);
  // One SDK retry for a blip, as in the API; the agent's own deadlines bound the total wait.
  const anthropic = new Anthropic({ apiKey: config.anthropicApiKey, maxRetries: 1 });
  const run = createQuestionRunner({
    model: createAnthropicModel({ messages: anthropic.messages, model: config.model }),
    books,
    limits: { maxSteps: config.maxSteps, timeoutMs: config.timeoutMs },
    onError: (error, context) => console.error(`[eval-runner] ${context} failed:`, error),
  });

  console.error(`[eval-runner] ${books.business.name} as of ${books.now.toISOString()}, model ${config.model}`);
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const written = await processLines(lines, run, write);
  console.error(`[eval-runner] answered ${written} request(s)`);
  return 0;
}

/** Waits for stdout to drain, so a large result never outruns the reader. */
async function write(line: string): Promise<void> {
  if (!process.stdout.write(line)) await once(process.stdout, "drain");
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    if (error instanceof RunnerConfigError || error instanceof InvalidBooksError) {
      console.error(error.message);
      process.exitCode = 2;
      return;
    }
    console.error("[eval-runner] stopped:", error);
    process.exitCode = 1;
  },
);
