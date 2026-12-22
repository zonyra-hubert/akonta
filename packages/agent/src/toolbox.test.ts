import { InvalidDateRangeError } from "@akonta/ledger";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ActionNotPossibleError } from "./errors.js";
import { money, moneySchema } from "./money.js";
import { BUSINESS_A, FIXTURE, FIXTURE_NOW } from "./testing/fixture.js";
import { InMemoryAgentDataSource } from "./testing/in-memory-data-source.js";
import { defineTool, type ToolContext } from "./tool.js";
import { InMemoryActionProposals } from "./testing/in-memory-proposals.js";
import { ALL_TOOLS, READ_ONLY_TOOLS, WRITE_TOOLS, createToolbox } from "./toolbox.js";

function context(): ToolContext {
  return { businessId: BUSINESS_A, now: FIXTURE_NOW, data: new InMemoryAgentDataSource(FIXTURE) };
}

/** A tool whose run() is whatever the test needs. */
function stubTool(run: () => Promise<unknown>) {
  return defineTool({
    name: "stub_tool",
    description: "A stub.",
    input: z.object({}).strict(),
    output: z.object({ total: moneySchema }).strict(),
    run: run as () => Promise<{ total: { pesewas: number; formatted: string } }>,
  });
}

describe("createToolbox", () => {
  it("offers the three read-only tools by default, in a stable order", () => {
    expect(createToolbox().definitions.map((tool) => tool.name)).toEqual([
      "get_revenue",
      "list_unpaid_invoices",
      "find_payment",
    ]);
    expect(READ_ONLY_TOOLS).toHaveLength(3);
  });

  it("keeps the write tools out of the default toolbox", () => {
    expect(WRITE_TOOLS.map((tool) => tool.name)).toEqual(["create_invoice", "send_reminder"]);
    expect(createToolbox(ALL_TOOLS).definitions.map((tool) => tool.name)).toEqual([
      "get_revenue",
      "list_unpaid_invoices",
      "find_payment",
      "create_invoice",
      "send_reminder",
    ]);
  });

  it("runs a write tool, which leaves a proposal and nothing else", async () => {
    const proposals = new InMemoryActionProposals();
    const result = await createToolbox(ALL_TOOLS).run(
      "send_reminder",
      { invoice_number: "INV-0001" },
      { ...context(), proposals },
    );
    expect(result).toMatchObject({ ok: true, tool: "send_reminder", output: { status: "awaiting_approval", action_id: "act_1" } });
    expect(proposals.proposed).toHaveLength(1);
  });

  it("turns a write tool's refusal into a result the model can pass on", async () => {
    const result = await createToolbox(ALL_TOOLS).run("send_reminder", { invoice_number: "INV-0001" }, context());
    expect(result).toEqual({
      ok: false,
      tool: "send_reminder",
      error: { code: "ACTION_NOT_POSSIBLE", message: expect.stringMatching(/cannot be made from here/) },
    });
  });

  it("refuses two tools with one name", () => {
    expect(() => createToolbox([READ_ONLY_TOOLS[0]!, READ_ONLY_TOOLS[0]!])).toThrow(/Two tools are called "get_revenue"/);
  });

  it("runs a tool and hands back its validated output", async () => {
    const result = await createToolbox().run("get_revenue", { period: "today" }, context());
    expect(result).toEqual({
      ok: true,
      tool: "get_revenue",
      output: expect.objectContaining({ revenue: { pesewas: 3_000, formatted: "GHS 30.00" } }),
    });
  });

  it("applies input defaults before running", async () => {
    const result = await createToolbox().run("find_payment", {}, context());
    expect(result.ok && (result.output as { payments: unknown[] }).payments).toHaveLength(5);
  });

  it("answers an unknown tool with an error result", async () => {
    expect(await createToolbox().run("delete_invoice", {}, context())).toEqual({
      ok: false,
      tool: "delete_invoice",
      error: { code: "UNKNOWN_TOOL", message: 'There is no tool called "delete_invoice"' },
    });
  });

  it("tells the model exactly which arguments were wrong", async () => {
    const result = await createToolbox().run("get_revenue", { period: "custom", to: "2026-12-01" }, context());
    expect(result).toEqual({
      ok: false,
      tool: "get_revenue",
      error: {
        code: "INVALID_INPUT",
        message: "Invalid input for get_revenue: from: is required with period=custom",
        issues: [{ path: "from", message: "is required with period=custom" }],
      },
    });
  });

  it.each([null, "today", 42, ["today"]])("refuses arguments that are not an object: %j", async (args) => {
    const result = await createToolbox().run("get_revenue", args, context());
    expect(result.ok === false && result.error.code).toBe("INVALID_INPUT");
  });

  it("passes a ledger refusal back as the model's to fix", async () => {
    const toolbox = createToolbox([stubTool(() => Promise.reject(new InvalidDateRangeError("it runs backwards")))]);
    const result = await toolbox.run("stub_tool", {}, context());
    expect(result.ok === false && result.error.code).toBe("INVALID_INPUT");
  });

  it("passes a write tool's refusal to the model word for word, as nothing to report", async () => {
    const onError = vi.fn();
    const refusal = new ActionNotPossibleError("stub_tool", 'No customer matches "Yaw". Ask the owner to check the name.');
    const toolbox = createToolbox([stubTool(() => Promise.reject(refusal))], { onError });
    expect(await toolbox.run("stub_tool", {}, context())).toEqual({
      ok: false,
      tool: "stub_tool",
      error: { code: "ACTION_NOT_POSSIBLE", message: 'No customer matches "Yaw". Ask the owner to check the name.' },
    });
    expect(onError).not.toHaveBeenCalled();
  });

  it("hides an unexpected failure from the model and reports it", async () => {
    const onError = vi.fn();
    const boom = new Error('relation "payments" does not exist');
    const toolbox = createToolbox([stubTool(() => Promise.reject(boom))], { onError });

    const result = await toolbox.run("stub_tool", {}, context());

    expect(result).toEqual({
      ok: false,
      tool: "stub_tool",
      error: { code: "TOOL_FAILED", message: expect.stringContaining("do not guess") },
    });
    expect(JSON.stringify(result)).not.toContain("relation");
    expect(onError).toHaveBeenCalledWith(boom, "stub_tool");
  });

  it("withholds output that breaks the tool's own schema", async () => {
    const onError = vi.fn();
    const wrong = { total: { pesewas: 12_345, formatted: "GHS 12,345.00" } };
    const toolbox = createToolbox([stubTool(async () => wrong)], { onError });

    const result = await toolbox.run("stub_tool", {}, context());

    expect(result.ok === false && result.error.code).toBe("INVALID_OUTPUT");
    expect(JSON.stringify(result)).not.toContain("12,345");
    expect(onError).toHaveBeenCalledOnce();
  });

  it("passes output that matches its schema", async () => {
    const toolbox = createToolbox([stubTool(async () => ({ total: money(12_345) }))]);
    expect(await toolbox.run("stub_tool", {}, context())).toEqual({
      ok: true,
      tool: "stub_tool",
      output: { total: { pesewas: 12_345, formatted: "GHS 123.45" } },
    });
  });

  it("works without an error hook", async () => {
    const toolbox = createToolbox([stubTool(() => Promise.reject(new Error("down")))]);
    expect((await toolbox.run("stub_tool", {}, context())).ok).toBe(false);
  });
});
