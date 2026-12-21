import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { DEFAULT_AGENT_LIMITS, resolveAgentLimits } from "./limits.js";

describe("resolveAgentLimits", () => {
  it("uses the defaults when nothing is overridden", () => {
    expect(resolveAgentLimits()).toEqual(DEFAULT_AGENT_LIMITS);
  });

  it("keeps defaults for anything left out or undefined", () => {
    expect(resolveAgentLimits({ maxSteps: 3, timeoutMs: undefined as unknown as number })).toEqual({
      ...DEFAULT_AGENT_LIMITS,
      maxSteps: 3,
    });
  });

  it("returns a frozen object", () => {
    expect(Object.isFrozen(resolveAgentLimits({ maxSteps: 2 }))).toBe(true);
  });

  it.each([
    ["maxSteps", 0],
    ["maxSteps", 21],
    ["maxSteps", 2.5],
    ["timeoutMs", 50],
    ["toolTimeoutMs", 60_001],
    ["maxTokens", 10],
    ["maxCorrections", -1],
    ["maxCorrections", 4],
  ] as const)("rejects %s = %s", (field, value) => {
    expect(() => resolveAgentLimits({ [field]: value })).toThrow(ZodError);
  });

  it("allows a short run without shortening every per-call timeout", () => {
    // Each call is capped by what is left of the run, so this is not a contradiction.
    expect(resolveAgentLimits({ timeoutMs: 10_000 })).toMatchObject({ timeoutMs: 10_000, modelTimeoutMs: 30_000 });
  });

  it("rejects unknown limits", () => {
    expect(() => resolveAgentLimits({ maxStep: 3 } as never)).toThrow(ZodError);
  });
});
