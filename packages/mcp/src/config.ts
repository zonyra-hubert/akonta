import { z } from "zod";

/** Paystack's API origin. */
export const PAYSTACK_BASE_URL = "https://api.paystack.co";
export const DEFAULT_TIMEOUT_MS = 10_000;

export type PaystackMode = "test" | "live";

/** Everything the server needs, read once at start-up. */
export interface ServerConfig {
  /** A Paystack secret key. Only ever sent to Paystack, never logged or returned by a tool. */
  readonly secretKey: string;
  /** Whether the key reads test-mode or live data, worked out from its prefix. */
  readonly mode: PaystackMode;
  readonly baseUrl: string;
  readonly timeoutMs: number;
}

/** Raised when the environment cannot produce a usable config. Its message never contains the key. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const SECRET_KEY_PATTERN = /^sk_(test|live)_[A-Za-z0-9]{20,100}$/;

/** "true"/"1"/"yes" turn a flag on; anything else, or nothing, leaves it off. */
const flagSchema = z
  .string()
  .optional()
  .transform((value) => ["true", "1", "yes"].includes((value ?? "").trim().toLowerCase()));

/** https anywhere, plain http only for a local stub, so the key never crosses the network unencrypted. */
const baseUrlSchema = z
  .url()
  .refine((value) => {
    const url = new URL(value);
    return url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url.hostname));
  }, "must use https (http is allowed only for localhost)")
  .transform((value) => value.replace(/\/+$/, ""));

const envSchema = z.object({
  PAYSTACK_SECRET_KEY: z
    .string({ error: "is required: set it to your Paystack secret key (sk_test_…)" })
    .trim()
    .refine((key) => !key.startsWith("pk_"), "is a public key (pk_…); use the secret key (sk_…)")
    .refine((key) => key.startsWith("pk_") || SECRET_KEY_PATTERN.test(key), "is not a Paystack secret key (sk_test_… or sk_live_…)"),
  PAYSTACK_ALLOW_LIVE: flagSchema,
  PAYSTACK_BASE_URL: baseUrlSchema.optional(),
  PAYSTACK_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(60_000).optional(),
});

/**
 * Builds the server config from environment variables.
 *
 * Live keys are refused unless `PAYSTACK_ALLOW_LIVE` is set: pointing an assistant at real
 * customers' payments should be a deliberate choice, and test mode is the safe default.
 *
 * @throws ConfigError naming every problem, without echoing the key.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const parsed = envSchema.safeParse(withoutBlanks(env));
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`);
    throw new ConfigError(`Invalid configuration:\n- ${problems.join("\n- ")}`);
  }
  const { PAYSTACK_SECRET_KEY: secretKey, PAYSTACK_ALLOW_LIVE: allowLive } = parsed.data;
  const mode: PaystackMode = secretKey.startsWith("sk_live_") ? "live" : "test";
  if (mode === "live" && !allowLive) {
    throw new ConfigError(
      "PAYSTACK_SECRET_KEY is a live key. Use a test key (sk_test_…), or set PAYSTACK_ALLOW_LIVE=true to read live data.",
    );
  }
  return {
    secretKey,
    mode,
    baseUrl: parsed.data.PAYSTACK_BASE_URL ?? PAYSTACK_BASE_URL,
    timeoutMs: parsed.data.PAYSTACK_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS,
  };
}

/** Treats `VAR=` (common in .env files and MCP client configs) as unset. */
function withoutBlanks(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].trim() !== ""),
  );
}

function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}
