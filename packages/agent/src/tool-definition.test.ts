import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineTool } from "./tool.js";
import { toClaudeTool, toClaudeTools } from "./tool-definition.js";

function toolWith(input: z.ZodType, name = "sample_tool") {
  return defineTool({
    name,
    description: "A sample.",
    input,
    output: z.object({}),
    run: async () => ({}),
  });
}

describe("toClaudeTool", () => {
  it("describes the input as a JSON Schema object with no dialect marker", () => {
    const definition = toClaudeTool(
      toolWith(
        z
          .object({
            customer: z.string().min(1).describe("Part of a name"),
            limit: z.number().int().min(1).max(20).default(10),
          })
          .strict(),
      ),
    );

    expect(definition).toEqual({
      name: "sample_tool",
      description: "A sample.",
      input_schema: {
        type: "object",
        properties: {
          customer: { type: "string", minLength: 1, description: "Part of a name" },
          limit: { type: "integer", minimum: 1, maximum: 20, default: 10 },
        },
        required: ["customer"],
        additionalProperties: false,
      },
    });
  });

  it("leaves fields with defaults optional, since the model may omit them", () => {
    const { input_schema } = toClaudeTool(toolWith(z.object({ limit: z.number().default(5) })));
    expect(input_schema.required).toBeUndefined();
  });

  it("accepts a tool that takes no arguments", () => {
    const { input_schema } = toClaudeTool(toolWith(z.object({}).strict()));
    expect(input_schema).toMatchObject({ type: "object", properties: {} });
  });

  it("refuses a tool whose input is not an object", () => {
    expect(() => toClaudeTool(toolWith(z.string()))).toThrow(/must take an object/);
  });

  it("keeps the order of a list of tools", () => {
    const names = toClaudeTools([toolWith(z.object({}), "b_tool"), toolWith(z.object({}), "a_tool")]).map(
      (tool) => tool.name,
    );
    expect(names).toEqual(["b_tool", "a_tool"]);
  });
});
