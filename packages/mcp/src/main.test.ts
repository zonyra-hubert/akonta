import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { main } from "./main.js";
import { fakeFetch, jsonResponse } from "./testing/fake-fetch.js";
import { SERVER_VERSION } from "./version.js";

const TEST_KEY = "sk_test_0123456789abcdef0123456789abcdef01234567";

describe("main", () => {
  it("reports a bad config on the log and fails without connecting", async () => {
    const lines: string[] = [];
    const [, serverTransport] = InMemoryTransport.createLinkedPair();
    const result = await main({ env: {}, log: (line) => lines.push(line), transport: serverTransport });

    expect(result).toEqual({ ok: false, exitCode: 1 });
    expect(lines.join("\n")).toContain("PAYSTACK_SECRET_KEY is required");
  });

  it("serves the tools over the given transport with the configured key", async () => {
    const lines: string[] = [];
    const fetchMock = fakeFetch(() => jsonResponse(200, { status: true, data: [{ currency: "GHS", balance: 500 }] }));
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const result = await main({
      env: { PAYSTACK_SECRET_KEY: TEST_KEY, PAYSTACK_BASE_URL: "http://localhost:4010" },
      log: (line) => lines.push(line),
      transport: serverTransport,
      fetch: fetchMock,
    });
    const client = new Client({ name: "test-client", version: "1.0.0" });
    await client.connect(clientTransport);

    const answer = await client.callTool({ name: "get_balance", arguments: {} });
    expect(answer.structuredContent).toEqual({
      mode: "test",
      balances: [{ minor: 500, currency: "GHS", formatted: "GHS 5.00" }],
    });
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("http://localhost:4010/balance");
    expect(lines).toEqual([`paystack-mcp ${SERVER_VERSION} ready: read-only, test mode`]);
    expect(lines.join("\n")).not.toContain(TEST_KEY);

    await client.close();
    if (result.ok) await result.close();
  });
});

const cliPath = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

describe.skipIf(!existsSync(cliPath))("built CLI", () => {
  it("exits 1 with a message on stderr and nothing on stdout when unconfigured", () => {
    const run = spawnSync(process.execPath, [cliPath], { env: { PATH: process.env.PATH }, encoding: "utf8", timeout: 10_000 });
    expect(run.status).toBe(1);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("PAYSTACK_SECRET_KEY is required");
  });

  const runCli = (...args: string[]) =>
    spawnSync(process.execPath, [cliPath, ...args], { env: { PATH: process.env.PATH }, encoding: "utf8", timeout: 10_000 });

  it("prints the version on stdout and exits 0, without needing a key", () => {
    const run = runCli("--version");
    expect(run.status).toBe(0);
    expect(run.stdout).toBe(`${SERVER_VERSION}\n`);
    expect(run.stderr).toBe("");
  });

  it("prints the usage on stdout for --help and exits 0", () => {
    const run = runCli("--help");
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("PAYSTACK_SECRET_KEY");
    expect(run.stderr).toBe("");
  });

  it("exits 2 with the usage on stderr, and nothing on stdout, for an unknown flag", () => {
    const run = runCli("--live");
    expect(run.status).toBe(2);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("Unknown option '--live'");
    expect(run.stderr).toContain("Usage:");
  });
});
