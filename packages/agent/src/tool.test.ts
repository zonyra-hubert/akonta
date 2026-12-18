import { describe, expect, it } from "vitest";
import { z } from "zod";
import { InvalidToolInputError, UnknownToolError, isToolError } from "./errors.js";
import { defineTool } from "./tool.js";

const echo = {
  name: "echo",
  description: "Repeats what it is given.",
  input: z.object({ text: z.string() }),
  output: z.object({ text: z.string() }),
  run: async ({ text }: { text: string }) => ({ text }),
};

describe("defineTool", () => {
  it("returns the tool, frozen", () => {
    const tool = defineTool(echo);
    expect(tool.name).toBe("echo");
    expect(Object.isFrozen(tool)).toBe(true);
  });

  it.each(["Echo", "echo-text", "1echo", "", "e".repeat(65), "echo text"])(
    "rejects the name %j",
    (name) => {
      expect(() => defineTool({ ...echo, name })).toThrow(TypeError);
    },
  );

  it("accepts a 64-character snake_case name", () => {
    expect(defineTool({ ...echo, name: `e${"_".repeat(63)}` }).name).toHaveLength(64);
  });

  it("rejects a blank description", () => {
    expect(() => defineTool({ ...echo, description: "  " })).toThrow(/needs a description/);
  });
});

describe("tool errors", () => {
  it("carry a stable code and a readable message", () => {
    const error = new InvalidToolInputError("get_revenue", [
      { path: "from", message: "Required" },
      { path: "", message: "from must not be after to" },
    ]);
    expect(error.code).toBe("INVALID_INPUT");
    expect(error.name).toBe("InvalidToolInputError");
    expect(error.message).toBe("Invalid input for get_revenue: from: Required; from must not be after to");
    expect(isToolError(error)).toBe(true);
  });

  it("name the missing tool", () => {
    const error = new UnknownToolError("delete_everything");
    expect(error.code).toBe("UNKNOWN_TOOL");
    expect(error.message).toContain('"delete_everything"');
  });

  it("are told apart from other errors", () => {
    expect(isToolError(new Error("boom"))).toBe(false);
  });
});
