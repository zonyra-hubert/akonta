/**
 * Deadlines for an agent run. Everything is driven by AbortSignals so a timeout actually cancels
 * the HTTP request to the model instead of leaving it running in the background, and every abort
 * carries one of the errors below as its reason, so callers can tell "too slow" from "gave up".
 */

/** What ran out of time: the whole run, one model call, or one tool call. */
export type TimeoutScope = "run" | "model" | "tool";

export class AgentTimeoutError extends Error {
  readonly code = "AGENT_TIMEOUT";

  constructor(
    readonly scope: TimeoutScope,
    readonly timeoutMs: number,
  ) {
    super(`The ${scope === "run" ? "agent run" : `${scope} call`} took longer than ${timeoutMs} ms`);
    this.name = "AgentTimeoutError";
  }
}

/** The caller stopped waiting, e.g. the owner closed the chat before the answer came. */
export class AgentAbortedError extends Error {
  readonly code = "AGENT_ABORTED";

  constructor() {
    super("The agent run was cancelled");
    this.name = "AgentAbortedError";
  }
}

/** A run's overall budget. Its signal aborts when the time is up or the caller gives up. */
export interface Deadline {
  readonly signal: AbortSignal;
  /** Milliseconds left before the deadline; 0 once it has passed. */
  remainingMs(): number;
  /** Stops the timer and detaches from the parent signal. Call when the run ends. */
  dispose(): void;
}

/**
 * Starts the clock on a run.
 *
 * @param parent the caller's signal; its abort becomes an {@link AgentAbortedError}.
 */
export function startDeadline(timeoutMs: number, parent?: AbortSignal): Deadline {
  const controller = new AbortController();
  const endsAt = Date.now() + timeoutMs;
  const timer = setTimeout(() => controller.abort(new AgentTimeoutError("run", timeoutMs)), timeoutMs);
  const onParentAbort = () => controller.abort(new AgentAbortedError());

  if (parent?.aborted) onParentAbort();
  else parent?.addEventListener("abort", onParentAbort, { once: true });

  return {
    signal: controller.signal,
    remainingMs: () => Math.max(0, endsAt - Date.now()),
    dispose() {
      clearTimeout(timer);
      parent?.removeEventListener("abort", onParentAbort);
    },
  };
}

export interface WithTimeoutOptions {
  readonly scope: Exclude<TimeoutScope, "run">;
  readonly timeoutMs: number;
  /** The run's signal: aborting it cancels this call too, with the run's reason. */
  readonly parent: AbortSignal;
}

/**
 * Runs `task` with its own timeout inside a run. The task gets a signal that aborts when either
 * runs out; the returned promise settles at that moment even if the task ignores its signal, so
 * a misbehaving client can never hold the run past its deadline.
 *
 * @throws AgentTimeoutError for this call's timeout, or the parent's reason if the run ended.
 */
export async function withTimeout<T>(
  task: (signal: AbortSignal) => Promise<T>,
  { scope, timeoutMs, parent }: WithTimeoutOptions,
): Promise<T> {
  if (parent.aborted) throw abortReason(parent);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new AgentTimeoutError(scope, timeoutMs)), timeoutMs);
  const onParentAbort = () => controller.abort(abortReason(parent));
  parent.addEventListener("abort", onParentAbort, { once: true });

  let rejectOnAbort: (reason: unknown) => void = () => {};
  const aborted = new Promise<never>((_, reject) => {
    rejectOnAbort = reject;
  });
  const onAbort = () => rejectOnAbort(abortReason(controller.signal));
  controller.signal.addEventListener("abort", onAbort, { once: true });

  try {
    return await Promise.race([task(controller.signal), aborted]);
  } finally {
    clearTimeout(timer);
    parent.removeEventListener("abort", onParentAbort);
    controller.signal.removeEventListener("abort", onAbort);
  }
}

/** True for the errors this module puts on a signal. */
export function isAgentCancellation(error: unknown): error is AgentTimeoutError | AgentAbortedError {
  return error instanceof AgentTimeoutError || error instanceof AgentAbortedError;
}

function abortReason(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  return reason instanceof Error ? reason : new AgentAbortedError();
}
