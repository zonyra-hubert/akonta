import { z } from "zod";
import type { AgentTool } from "./tool.js";

/** A JSON Schema object describing a tool's arguments. */
export type JsonSchemaObject = { readonly type: "object" } & Readonly<Record<string, unknown>>;

/**
 * A tool as the Claude Messages API takes it in `tools`. Mirrors the SDK's `Tool` type without
 * depending on the SDK, so this package stays usable from anything that speaks JSON.
 */
export interface ClaudeToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly input_schema: JsonSchemaObject;
}

/**
 * Turns a tool into the definition the model is shown, generated from the same Zod schema that
 * validates the model's arguments, so the two can never drift apart.
 *
 * The schema describes the *input* side: fields with defaults are optional to the model.
 *
 * @throws TypeError if the input schema is not an object, which the Claude API requires.
 */
export function toClaudeTool(tool: AgentTool): ClaudeToolDefinition {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(tool.input, { io: "input", target: "draft-2020-12" });
  if (schema.type !== "object") {
    throw new TypeError(`Tool "${tool.name}" must take an object as input, not ${String(schema.type ?? "anything")}`);
  }
  return { name: tool.name, description: tool.description, input_schema: { ...schema, type: "object" } };
}

/** Definitions for a set of tools, in the order given. */
export function toClaudeTools(tools: readonly AgentTool[]): ClaudeToolDefinition[] {
  return tools.map(toClaudeTool);
}
