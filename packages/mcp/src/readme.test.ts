import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeAll, describe, expect, it } from "vitest";
import { createPaystackReadClient } from "./client.js";
import { createPaystackMcpServer } from "./server.js";
import { fakeFetch, jsonResponse } from "./testing/fake-fetch.js";

/** The README is the package's front page on npm, so its tool lists are held to the server's. */
const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");

/**
 * The tool named first in `column` of each row of the first table under `heading`. Cells may
 * go on to name arguments (`customer`, `from`/`to`); the tool always comes first.
 */
function toolsInTable(heading: string, column: number): string[] {
  const lines = readme.slice(readme.indexOf(`## ${heading}\n`)).split("\n");
  const first = lines.findIndex((line) => line.startsWith("|"));
  const table = lines.slice(first, lines.findIndex((line, i) => i > first && !line.startsWith("|")));
  return table
    .slice(2) // the header row and the --- row
    .map((row) => /`([a-z_]+)`/.exec(row.split("|")[column + 1] ?? "")?.[1])
    .filter((name): name is string => name !== undefined);
}

let registered: string[] = [];

beforeAll(async () => {
  const client = createPaystackReadClient({
    secretKey: "sk_test_0123456789abcdef0123456789abcdef01234567",
    baseUrl: "https://api.example.com",
    timeoutMs: 1_000,
    fetch: fakeFetch(() => jsonResponse(500, {})),
  });
  const server = createPaystackMcpServer({ client, mode: "test" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const mcp = new Client({ name: "readme-test", version: "1.0.0" });
  await Promise.all([server.connect(serverTransport), mcp.connect(clientTransport)]);
  registered = (await mcp.listTools()).tools.map((tool) => tool.name).sort();
  await mcp.close();
});

describe("README", () => {
  it("lists exactly the tools the server registers, once each", () => {
    const listed = toolsInTable("Tools", 0);
    expect([...listed].sort()).toEqual(registered);
  });

  it("only suggests questions answered by tools that exist", () => {
    const suggested = toolsInTable("Ask it", 1);
    expect(suggested.length).toBeGreaterThan(0);
    expect(suggested.filter((name) => !registered.includes(name))).toEqual([]);
  });

  it("states how many tools there are", () => {
    const words = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
    expect(readme).toContain(`The ${words[registered.length]} tools appear`);
  });
});
