import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { createPaystackReadClient } from "./client.js";
import { ConfigError, loadConfig } from "./config.js";
import { createPaystackMcpServer } from "./server.js";
import { SERVER_NAME, SERVER_VERSION } from "./version.js";

export interface MainOptions {
  readonly env: NodeJS.ProcessEnv;
  /** Where to log. Never stdout: over stdio that is the protocol channel. */
  readonly log: (line: string) => void;
  readonly transport: Transport;
  /** Injected for tests; defaults to the global fetch. */
  readonly fetch?: typeof fetch;
}

export type MainResult = { ok: true; close: () => Promise<void> } | { ok: false; exitCode: number };

/**
 * Reads the config, builds the server and connects it to `transport`. A bad config is reported
 * on the log and returned as a failure, so the process exits without ever speaking the protocol.
 */
export async function main({ env, log, transport, fetch }: MainOptions): Promise<MainResult> {
  let config;
  try {
    config = loadConfig(env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    log(`${SERVER_NAME}: ${error.message}`);
    return { ok: false, exitCode: 1 };
  }

  const client = createPaystackReadClient({ ...config, fetch });
  const server = createPaystackMcpServer({ client, mode: config.mode });
  await server.connect(transport);
  log(`${SERVER_NAME} ${SERVER_VERSION} ready: read-only, ${config.mode} mode`);
  return { ok: true, close: () => server.close() };
}
