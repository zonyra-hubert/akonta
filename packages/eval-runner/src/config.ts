import { parseArgs } from "node:util";
import { z } from "zod";

/** `FOO=` in a .env file means "not set", not "set to the empty string". */
function blankAsUnset<S extends z.ZodType>(schema: S) {
  return z.preprocess((value) => (value === "" ? undefined : value), schema);
}

/**
 * The same variables, rules and defaults as the API's chat agent, so an eval measures the agent
 * as owners get it. Point ANTHROPIC_MODEL elsewhere to compare models.
 */
const envSchema = z.object({
  ANTHROPIC_API_KEY: blankAsUnset(
    z.string({ error: "ANTHROPIC_API_KEY is required to run the evals" }).startsWith("sk-ant-", "ANTHROPIC_API_KEY must start with sk-ant-"),
  ),
  ANTHROPIC_MODEL: blankAsUnset(
    z
      .string()
      .regex(/^[a-z0-9][a-z0-9.:@_-]*$/i, "ANTHROPIC_MODEL must be a model id")
      .default("claude-sonnet-4-5"),
  ),
  AGENT_MAX_STEPS: blankAsUnset(z.coerce.number().int().min(1).max(20).default(6)),
  AGENT_TIMEOUT_MS: blankAsUnset(z.coerce.number().int().min(1_000).max(300_000).default(45_000)),
});

export interface RunnerConfig {
  /** Path to the books JSON every question is answered from. */
  readonly booksPath: string;
  readonly anthropicApiKey: string;
  readonly model: string;
  readonly maxSteps: number;
  readonly timeoutMs: number;
}

/** Thrown for a bad command line or environment; the message is meant for the person running it. */
export class RunnerConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RunnerConfigError";
  }
}

export const USAGE = "Usage: akonta-eval-runner --books <path/to/books.json> < requests.jsonl > results.jsonl";

/**
 * Reads the command line (`--books <path>`) and the environment.
 *
 * @throws RunnerConfigError listing everything that is missing or wrong.
 */
export function loadRunnerConfig(argv: readonly string[], env: NodeJS.ProcessEnv): RunnerConfig {
  let booksPath: string | undefined;
  try {
    const { values } = parseArgs({ args: [...argv], options: { books: { type: "string" } }, strict: true });
    booksPath = values.books;
  } catch (error) {
    throw new RunnerConfigError(`${(error as Error).message}\n${USAGE}`);
  }

  const problems: string[] = [];
  if (booksPath === undefined || booksPath.trim() === "") problems.push("--books is required");
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) problems.push(...parsed.error.issues.map((issue) => issue.message));
  if (problems.length > 0 || !parsed.success || booksPath === undefined) {
    throw new RunnerConfigError(`${problems.join("\n")}\n${USAGE}`);
  }

  return {
    booksPath,
    anthropicApiKey: parsed.data.ANTHROPIC_API_KEY,
    model: parsed.data.ANTHROPIC_MODEL,
    maxSteps: parsed.data.AGENT_MAX_STEPS,
    timeoutMs: parsed.data.AGENT_TIMEOUT_MS,
  };
}
