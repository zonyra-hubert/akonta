#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { parseCliArgs, usage, type CliCommand } from "./args.js";
import { main } from "./main.js";
import { SERVER_NAME, SERVER_VERSION } from "./version.js";

/** Logs go to stderr: stdout carries the MCP protocol when a client launches us over stdio. */
const log = (line: string) => process.stderr.write(`${line}\n`);

const command = parseCliArgs(process.argv.slice(2));
if (command.kind !== "serve") {
  process.exit(answerWithoutServing(command));
}

const result = await main({ env: process.env, log, transport: new StdioServerTransport() });

if (!result.ok) {
  process.exit(result.exitCode);
}

const { close } = result;
let closing = false;
const shutdown = () => {
  if (closing) return;
  closing = true;
  close()
    .catch((error: unknown) => log(`${SERVER_NAME}: error while closing: ${String(error)}`))
    .finally(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
// The client closing our stdin means the session is over.
process.stdin.on("end", shutdown);

/** Prints what `--help`, `--version` or a bad flag call for, and returns the exit code. */
function answerWithoutServing(command: Exclude<CliCommand, { kind: "serve" }>): number {
  switch (command.kind) {
    case "help":
      process.stdout.write(usage());
      return 0;
    case "version":
      process.stdout.write(`${SERVER_VERSION}\n`);
      return 0;
    case "invalid":
      log(`${SERVER_NAME}: ${command.message}\n`);
      process.stderr.write(usage());
      return 2;
  }
}
