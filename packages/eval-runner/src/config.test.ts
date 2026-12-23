import { describe, expect, it } from "vitest";
import { RunnerConfigError, loadRunnerConfig } from "./config.js";

const KEY = "sk-ant-test-key";

describe("loadRunnerConfig", () => {
  it("defaults to the API's model and limits", () => {
    expect(loadRunnerConfig(["--books", "books.json"], { ANTHROPIC_API_KEY: KEY })).toEqual({
      booksPath: "books.json",
      anthropicApiKey: KEY,
      model: "claude-sonnet-4-5",
      maxSteps: 6,
      timeoutMs: 45_000,
    });
  });

  it("reads overrides, treating blank values as unset", () => {
    const config = loadRunnerConfig(["--books=b.json"], {
      ANTHROPIC_API_KEY: KEY,
      ANTHROPIC_MODEL: "claude-opus-4-1",
      AGENT_MAX_STEPS: "8",
      AGENT_TIMEOUT_MS: "",
    });
    expect(config).toMatchObject({ booksPath: "b.json", model: "claude-opus-4-1", maxSteps: 8, timeoutMs: 45_000 });
  });

  it("lists every problem at once", () => {
    expect(() => loadRunnerConfig([], { AGENT_MAX_STEPS: "99" })).toThrow(
      expect.objectContaining({
        name: "RunnerConfigError",
        message: expect.stringMatching(/--books is required[\s\S]*ANTHROPIC_API_KEY is required[\s\S]*Usage:/),
      }),
    );
  });

  it("rejects keys that are not Anthropic keys and unknown flags", () => {
    expect(() => loadRunnerConfig(["--books", "b.json"], { ANTHROPIC_API_KEY: "sk-live" })).toThrow(/must start with sk-ant-/);
    expect(() => loadRunnerConfig(["--books", "b.json", "--fast"], { ANTHROPIC_API_KEY: KEY })).toThrow(RunnerConfigError);
  });
});
