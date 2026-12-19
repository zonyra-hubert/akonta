import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AgentAbortedError,
  AgentTimeoutError,
  isAgentCancellation,
  startDeadline,
  withTimeout,
} from "./timeouts.js";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** A task that never settles on its own and ignores its signal. */
const hang = () => new Promise<never>(() => {});

describe("startDeadline", () => {
  it("aborts with a run timeout when the time is up", () => {
    const deadline = startDeadline(1_000);
    vi.advanceTimersByTime(999);
    expect(deadline.signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(deadline.signal.reason).toEqual(new AgentTimeoutError("run", 1_000));
  });

  it("counts down what is left", () => {
    const deadline = startDeadline(1_000);
    vi.advanceTimersByTime(400);
    expect(deadline.remainingMs()).toBe(600);
    vi.advanceTimersByTime(5_000);
    expect(deadline.remainingMs()).toBe(0);
  });

  it("turns the caller's abort into AgentAbortedError", () => {
    const caller = new AbortController();
    const deadline = startDeadline(1_000, caller.signal);
    caller.abort();
    expect(deadline.signal.reason).toBeInstanceOf(AgentAbortedError);
  });

  it("starts aborted if the caller already gave up", () => {
    const caller = new AbortController();
    caller.abort();
    expect(startDeadline(1_000, caller.signal).signal.reason).toBeInstanceOf(AgentAbortedError);
  });

  it("stops the timer and ignores the caller once disposed", () => {
    const caller = new AbortController();
    const deadline = startDeadline(1_000, caller.signal);
    deadline.dispose();
    caller.abort();
    vi.advanceTimersByTime(2_000);
    expect(deadline.signal.aborted).toBe(false);
  });
});

describe("withTimeout", () => {
  it("returns the task's result", async () => {
    const run = new AbortController();
    await expect(withTimeout(async () => 42, { scope: "tool", timeoutMs: 100, parent: run.signal })).resolves.toBe(42);
  });

  it("rejects with this call's timeout even if the task ignores its signal", async () => {
    const run = new AbortController();
    const result = withTimeout(hang, { scope: "model", timeoutMs: 100, parent: run.signal });
    vi.advanceTimersByTime(100);
    await expect(result).rejects.toEqual(new AgentTimeoutError("model", 100));
  });

  it("aborts the task's signal on timeout, so it can cancel its request", async () => {
    const run = new AbortController();
    let seen: AbortSignal | undefined;
    const result = withTimeout(
      (signal) => {
        seen = signal;
        return hang();
      },
      { scope: "model", timeoutMs: 100, parent: run.signal },
    );
    vi.advanceTimersByTime(100);
    await result.catch(() => {});
    expect(seen?.aborted).toBe(true);
  });

  it("rejects with the run's reason when the run ends first", async () => {
    const run = startDeadline(50);
    const result = withTimeout(hang, { scope: "tool", timeoutMs: 1_000, parent: run.signal });
    vi.advanceTimersByTime(50);
    await expect(result).rejects.toEqual(new AgentTimeoutError("run", 50));
  });

  it("does not start the task once the run is over", async () => {
    const run = new AbortController();
    run.abort(new AgentAbortedError());
    const task = vi.fn(async () => 1);
    await expect(withTimeout(task, { scope: "tool", timeoutMs: 100, parent: run.signal })).rejects.toBeInstanceOf(
      AgentAbortedError,
    );
    expect(task).not.toHaveBeenCalled();
  });

  it("passes the task's own failure through", async () => {
    const run = new AbortController();
    const boom = new Error("boom");
    await expect(
      withTimeout(async () => Promise.reject(boom), { scope: "tool", timeoutMs: 100, parent: run.signal }),
    ).rejects.toBe(boom);
  });

  it("clears its timer after the task settles", async () => {
    const run = new AbortController();
    await withTimeout(async () => 1, { scope: "tool", timeoutMs: 100, parent: run.signal });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("isAgentCancellation", () => {
  it("recognises timeouts and aborts only", () => {
    expect(isAgentCancellation(new AgentTimeoutError("run", 1))).toBe(true);
    expect(isAgentCancellation(new AgentAbortedError())).toBe(true);
    expect(isAgentCancellation(new Error("other"))).toBe(false);
  });
});
