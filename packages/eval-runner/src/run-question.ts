import {
  AgentTimeoutError,
  READ_ONLY_TOOLS,
  buildSystemPrompt,
  createToolbox,
  isModelError,
  runAgent,
  type AgentLimits,
  type AgentToolCall,
  type ModelClient,
  type Toolbox,
} from "@akonta/agent";
import type { Books } from "./books.js";
import type { EvalErrorCode, EvalRequest, EvalResult, EvalToolCall } from "./protocol.js";
import { SeededAgentDataSource } from "./seeded-data-source.js";

export interface QuestionRunnerOptions {
  readonly model: ModelClient;
  readonly books: Books;
  readonly limits?: Partial<AgentLimits>;
  /** Called with the real error behind an `internal` result or a failing tool, for the log. */
  readonly onError?: (error: unknown, context: string) => void;
  /** Wall-clock source for `durationMs`; injectable for tests. */
  readonly clock?: () => number;
}

export type QuestionRunner = (request: EvalRequest) => Promise<EvalResult>;

/**
 * Answers eval questions the way `POST /v1/chat` answers an owner: the same system prompt, the
 * read-only toolbox and the agent loop with its guardrail. Only the data source differs, and the
 * moment "now" is pinned to the books', so the same question always means the same days.
 *
 * Each question is a fresh one-turn conversation; nothing carries over between cases.
 *
 * Never throws: a failed run becomes an error result so one bad case cannot end the whole eval.
 */
export function createQuestionRunner({
  model,
  books,
  limits,
  onError,
  clock = () => performance.now(),
}: QuestionRunnerOptions): QuestionRunner {
  const data = new SeededAgentDataSource(books);
  const toolbox: Toolbox = createToolbox(READ_ONLY_TOOLS, {
    ...(onError && { onError: (error, tool) => onError(error, `tool ${tool}`) }),
  });
  const { id: businessId, name: businessName } = books.business;
  const system = buildSystemPrompt({ now: books.now, businessName });

  return async ({ id, question }) => {
    const started = clock();
    const elapsed = () => Math.round(clock() - started);
    try {
      const result = await runAgent({
        model,
        toolbox,
        context: { businessId, now: books.now, data },
        system,
        names: [businessName],
        messages: [{ role: "user", content: question }],
        ...(limits && { limits }),
      });
      return {
        id,
        ok: true,
        answer: result.answer,
        stopReason: result.stopReason,
        steps: result.steps,
        corrections: result.corrections,
        unsupportedFigures: result.unsupportedFigures,
        toolCalls: result.toolCalls.map(toEvalToolCall),
        usage: result.usage,
        durationMs: elapsed(),
      };
    } catch (error) {
      const code = errorCode(error);
      if (code === "internal") onError?.(error, `question ${id}`);
      return { id, ok: false, error: { code, message: errorMessage(error) }, durationMs: elapsed() };
    }
  };
}

function toEvalToolCall({ name, input, result }: AgentToolCall): EvalToolCall {
  return result.ok
    ? { name, input, ok: true, output: result.output }
    : { name, input, ok: false, error: { code: result.error.code, message: result.error.message } };
}

function errorCode(error: unknown): EvalErrorCode {
  if (isModelError(error)) return "model_error";
  if (error instanceof AgentTimeoutError) return "timeout";
  return "internal";
}

function errorMessage(error: unknown): string {
  if (isModelError(error)) return `${error.code}: ${error.message}`;
  return error instanceof Error ? error.message : String(error);
}
