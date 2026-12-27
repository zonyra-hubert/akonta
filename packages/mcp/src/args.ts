import { parseArgs } from "node:util";
import { PACKAGE_NAME, SERVER_NAME, SERVER_VERSION } from "./version.js";

/** What the command line asked for. Anything but `serve` is answered without touching Paystack. */
export type CliCommand =
  | { readonly kind: "serve" }
  | { readonly kind: "help" }
  | { readonly kind: "version" }
  | { readonly kind: "invalid"; readonly message: string };

/**
 * Reads the CLI's arguments (without the node and script paths). The server is configured only
 * through the environment, so the only flags are `--help` and `--version`; anything else is
 * refused rather than ignored, since a mistyped flag usually means a misconfigured client.
 */
export function parseCliArgs(argv: readonly string[]): CliCommand {
  let values: { help?: boolean; version?: boolean };
  try {
    ({ values } = parseArgs({
      args: [...argv],
      options: {
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    return { kind: "invalid", message: error instanceof Error ? error.message : String(error) };
  }
  if (values.help) return { kind: "help" };
  if (values.version) return { kind: "version" };
  return { kind: "serve" };
}

/** The text `--help` prints. */
export function usage(): string {
  return `${SERVER_NAME} ${SERVER_VERSION}: read-only Paystack tools over the Model Context Protocol

Usage:
  ${SERVER_NAME}              serve MCP over stdio (an MCP client normally starts this)
  ${SERVER_NAME} --help       show this help
  ${SERVER_NAME} --version    print the version

Environment:
  PAYSTACK_SECRET_KEY   required; a Paystack secret key, test (sk_test_…) by default
  PAYSTACK_ALLOW_LIVE   set to true to accept a live key (sk_live_…)
  PAYSTACK_TIMEOUT_MS   per-request timeout, 1000-60000 (default 10000)
  PAYSTACK_BASE_URL     another API origin, e.g. a local stub

Run without installing:
  npx -y ${PACKAGE_NAME}
`;
}
