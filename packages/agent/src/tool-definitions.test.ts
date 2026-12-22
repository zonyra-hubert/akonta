import { describe, expect, it } from "vitest";
import { ALL_TOOLS, createToolbox } from "./toolbox.js";

/**
 * The tool definitions are part of the agent's prompt: a reworded description or a new field
 * changes how the model behaves. Pinning them in a reviewable JSON file makes every such change
 * show up in the diff. Run `pnpm --filter @akonta/agent test -u` to accept an intended change.
 */
describe("tool definitions", () => {
  const { definitions } = createToolbox(ALL_TOOLS);

  it("match the reviewed copy", async () => {
    await expect(`${JSON.stringify(definitions, null, 2)}\n`).toMatchFileSnapshot("__snapshots__/tool-definitions.json");
  });

  it.each(definitions.map((definition) => [definition.name, definition] as const))(
    "%s describes every argument, so the model knows how to fill it",
    (_name, definition) => {
      const properties = (definition.input_schema.properties ?? {}) as Record<string, { description?: string }>;
      for (const [field, schema] of Object.entries(properties)) {
        expect(schema.description, `${definition.name}.${field}`).toMatch(/\S/);
      }
    },
  );

  it.each(definitions.map((definition) => [definition.name, definition] as const))(
    "%s refuses arguments it does not know",
    (_name, definition) => {
      expect(definition.input_schema.additionalProperties).toBe(false);
    },
  );

  it("tell the model that write tools only prepare a change for the owner to approve", () => {
    for (const name of ["create_invoice", "send_reminder"]) {
      expect(definitions.find((definition) => definition.name === name)?.description).toMatch(/does NOT .*Approve/);
    }
  });

  it("never offers the model a way to pick the business", () => {
    const fields = definitions.flatMap((definition) => Object.keys(definition.input_schema.properties ?? {}));
    expect(fields.filter((field) => /business/i.test(field))).toEqual([]);
  });
});
