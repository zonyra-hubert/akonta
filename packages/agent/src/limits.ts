import { z } from "zod";

/**
 * How far one agent run may go before it is cut off. Every bound exists because the loop talks
 * to a model that could, in principle, keep calling tools forever, and an owner waiting on a
 * phone over mobile data should get an answer or a clear "try again" in seconds.
 */
export interface AgentLimits {
  /** Model calls per run. A run that still wants tools after this many stops with `max_steps`. */
  readonly maxSteps: number;
  /** Wall-clock budget for the whole run, model calls and tools together. */
  readonly timeoutMs: number;
  /** Budget for one model call. Also bounded by what is left of `timeoutMs`. */
  readonly modelTimeoutMs: number;
  /**
   * Budget for one tool call, also bounded by what is left of `timeoutMs`. A slow tool becomes an
   * error result the model can explain.
   */
  readonly toolTimeoutMs: number;
  /** Output tokens the model may write per call. */
  readonly maxTokens: number;
  /**
   * Times the model may rewrite an answer that stated a figure no tool returned, before the
   * answer is withheld. Each rewrite is a model call, so it also counts towards `maxSteps`.
   */
  readonly maxCorrections: number;
}

export const DEFAULT_AGENT_LIMITS: AgentLimits = Object.freeze({
  maxSteps: 6,
  timeoutMs: 45_000,
  modelTimeoutMs: 30_000,
  toolTimeoutMs: 5_000,
  maxTokens: 1_024,
  maxCorrections: 1,
});

const milliseconds = (max: number) => z.number().int().min(100).max(max);

/**
 * Accepts a partial override; whatever is left out keeps its default. A per-call timeout longer
 * than the run's is allowed: each call only ever gets what is left of the run's budget.
 */
export const agentLimitsSchema = z
  .object({
    maxSteps: z.number().int().min(1).max(20),
    timeoutMs: milliseconds(300_000),
    modelTimeoutMs: milliseconds(300_000),
    toolTimeoutMs: milliseconds(60_000),
    maxTokens: z.number().int().min(64).max(8_192),
    maxCorrections: z.number().int().min(0).max(3),
  })
  .partial()
  .strict()
  .transform((overrides): AgentLimits => ({ ...DEFAULT_AGENT_LIMITS, ...stripUndefined(overrides) }));

/**
 * Fills in defaults and checks the bounds.
 *
 * @throws z.ZodError if a limit is out of range or unknown.
 */
export function resolveAgentLimits(overrides: Partial<AgentLimits> = {}): AgentLimits {
  return Object.freeze(agentLimitsSchema.parse(overrides));
}

function stripUndefined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}
