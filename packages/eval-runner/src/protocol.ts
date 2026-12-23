import { z } from "zod";

/**
 * The runner speaks JSON Lines over stdio: one request per line in, one result per line out, in
 * the same order. The Python suite (evals/akonta_evals/runner.py) is the other end; change both
 * together.
 */

/** Longest question accepted, matching what the chat endpoint takes from an owner. */
export const MAX_QUESTION_LENGTH = 2_000;

export const evalRequestSchema = z
  .object({
    /** The case id, echoed back so results can be matched to cases. */
    id: z.string().trim().min(1).max(100),
    question: z.string().trim().min(1).max(MAX_QUESTION_LENGTH),
  })
  .strict();

export type EvalRequest = z.output<typeof evalRequestSchema>;

/** A tool the agent called, as the suite scores it. */
export type EvalToolCall =
  | { readonly name: string; readonly input: unknown; readonly ok: true; readonly output: unknown }
  | { readonly name: string; readonly input: unknown; readonly ok: false; readonly error: { readonly code: string; readonly message: string } };

/**
 * Why a question got no answer at all.
 * - `invalid_request`: the line was not a valid request.
 * - `model_error`: the Claude API failed (bad key, overloaded, rate limited).
 * - `timeout`: the run used up its time budget.
 * - `internal`: anything else; a bug in the runner or the agent.
 */
export type EvalErrorCode = "invalid_request" | "model_error" | "timeout" | "internal";

export type EvalResult =
  | {
      readonly id: string;
      readonly ok: true;
      /** The model's final text; empty unless `stopReason` is `answered`. */
      readonly answer: string;
      readonly stopReason: string;
      readonly steps: number;
      readonly corrections: number;
      /** With `ungrounded`, the figures the guardrail could not match to a tool result. */
      readonly unsupportedFigures: readonly string[];
      readonly toolCalls: readonly EvalToolCall[];
      readonly usage: { readonly inputTokens: number; readonly outputTokens: number };
      readonly durationMs: number;
    }
  | {
      /** Null when the line was too broken to read an id from. */
      readonly id: string | null;
      readonly ok: false;
      readonly error: { readonly code: EvalErrorCode; readonly message: string };
      readonly durationMs: number;
    };

export type ParsedLine =
  | { readonly ok: true; readonly request: EvalRequest }
  | { readonly ok: false; readonly result: EvalResult };

/** Reads one input line. A bad line becomes an `invalid_request` result, never an exception. */
export function parseRequestLine(line: string): ParsedLine {
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return invalid(null, "the line is not JSON");
  }
  const parsed = evalRequestSchema.safeParse(json);
  if (parsed.success) return { ok: true, request: parsed.data };
  const message = parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ");
  return invalid(idOf(json), message);
}

/** One output line, newline included. */
export function formatResultLine(result: EvalResult): string {
  return `${JSON.stringify(result)}\n`;
}

function invalid(id: string | null, message: string): ParsedLine {
  return { ok: false, result: { id, ok: false, error: { code: "invalid_request", message }, durationMs: 0 } };
}

/** Echoes a usable id from a request that failed validation elsewhere, so the suite can still match it. */
function idOf(json: unknown): string | null {
  if (typeof json !== "object" || json === null || !("id" in json)) return null;
  const { id } = json;
  return typeof id === "string" && id.trim() !== "" ? id : null;
}
