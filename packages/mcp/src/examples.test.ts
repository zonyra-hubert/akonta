import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ConfigError, loadConfig } from "./config.js";
import { PACKAGE_NAME } from "./version.js";

/**
 * The example client configs are what people copy, so they are checked like code: the right
 * package and bin, a placeholder that can never pass for a key, and test mode by default.
 */
const examplesDir = new URL("../examples/", import.meta.url);

const serverEntry = z
  .object({
    command: z.enum(["npx", "node"]),
    args: z.array(z.string()).min(1),
    env: z.object({ PAYSTACK_SECRET_KEY: z.string() }).catchall(z.string()),
  })
  .strict();
const clientConfig = z.object({ mcpServers: z.object({ paystack: serverEntry }).strict() }).strict();

const binTarget = z
  .object({ bin: z.record(z.string(), z.string()) })
  .parse(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")))
  .bin["paystack-mcp"]!.replace(/^\.\//, "");

const examples = readdirSync(examplesDir)
  // tsconfig.json typechecks the TypeScript examples; every other JSON file is a client config.
  .filter((file) => file.endsWith(".json") && file !== "tsconfig.json")
  .map((file) => ({ file, config: clientConfig.parse(JSON.parse(readFileSync(new URL(file, examplesDir), "utf8"))) }));

describe("example client configs", () => {
  it("exist for Claude Desktop, a project and a local checkout", () => {
    expect(examples.map(({ file }) => file).sort()).toEqual(["claude_desktop_config.json", "local-checkout.json", "mcp.json"]);
  });

  it.each(examples)("$file starts the published package or the built bin", ({ config }) => {
    const { command, args } = config.mcpServers.paystack;
    if (command === "npx") {
      expect(args).toEqual(["-y", PACKAGE_NAME]);
    } else {
      expect(args).toHaveLength(1);
      expect(args[0]).toMatch(new RegExp(`/packages/mcp/${binTarget.replace(/\./g, "\\.")}$`));
    }
  });

  it.each(examples)("$file holds a placeholder, never something that passes for a key", ({ config }) => {
    const key = config.mcpServers.paystack.env.PAYSTACK_SECRET_KEY;
    if (key === "${PAYSTACK_SECRET_KEY}") return;
    expect(key.startsWith("sk_test_")).toBe(true);
    expect(() => loadConfig({ PAYSTACK_SECRET_KEY: key })).toThrow(ConfigError);
  });

  it.each(examples)("$file stays in test mode", ({ config }) => {
    expect(Object.keys(config.mcpServers.paystack.env)).toEqual(["PAYSTACK_SECRET_KEY"]);
  });
});

describe("README", () => {
  it("shows the Claude Desktop config exactly as the example file has it", () => {
    const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    const section = readme.slice(readme.indexOf("## Use it with Claude Desktop"));
    const block = /```json\n([\s\S]*?)```/.exec(section)?.[1];
    expect(block).toBeDefined();
    const example = readFileSync(new URL("claude_desktop_config.json", examplesDir), "utf8");
    expect(JSON.parse(block!)).toEqual(JSON.parse(example));
  });
});
