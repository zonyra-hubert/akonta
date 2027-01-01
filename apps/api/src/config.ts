import { PAYSTACK_BASE_URL } from "@akonta/paystack";
import { deriveServiceTokenKey } from "@akonta/service-auth";
import { z } from "zod";
import { parseEncryptionKey } from "./crypto/secret-box.js";
import { LOG_LEVELS, type LogLevel } from "./observability/logger.js";
import { DEFAULT_CHAT_LIMIT_PER_MINUTE, DEFAULT_WEBHOOK_LIMIT_PER_MINUTE } from "./rate-limit/limits.js";

/** Hosts that never leave the machine, so plain http to them cannot leak a secret in transit. */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * An optional override for a third-party API origin that our secrets are sent to. https only,
 * except for a stub on this machine (the end-to-end tests run fakes on localhost); anything else
 * would put a secret key on the wire in clear text.
 */
function serviceOrigin(name: string) {
  return blankAsUnset(
    z
      .url({ protocol: /^https?$/, error: `${name} must be an http(s) URL` })
      .refine((value) => {
        // z.url() has already reported a value that does not parse; this check is for real URLs.
        if (!URL.canParse(value)) return true;
        const url = new URL(value);
        return url.protocol === "https:" || LOOPBACK_HOSTS.has(url.hostname);
      }, `${name} must use https unless it points at localhost`)
      .transform((value) => value.replace(/\/+$/, ""))
      .optional(),
  );
}

/**
 * Environment variables the API needs, validated once at startup so a missing secret fails
 * the boot with a clear message rather than the first request that needs it.
 */
/** How much the API and worker log; `info` unless set. */
const logLevelSchema = blankAsUnset(
  z.enum(LOG_LEVELS, { error: `LOG_LEVEL must be one of ${LOG_LEVELS.join(", ")}` }).default("info"),
);

/**
 * Sentry error reporting, shared by the API and worker. Off without SENTRY_DSN. The environment
 * defaults to NODE_ENV (the Docker images set production), else development.
 */
const sentryEnvShape = {
  SENTRY_DSN: blankAsUnset(z.url({ protocol: /^https?$/, error: "SENTRY_DSN must be the DSN URL from Sentry" }).optional()),
  SENTRY_ENVIRONMENT: blankAsUnset(z.string().regex(/^[\w.-]{1,64}$/, "SENTRY_ENVIRONMENT must be a short name").optional()),
  SENTRY_RELEASE: blankAsUnset(z.string().max(200).optional()),
  NODE_ENV: blankAsUnset(z.string().optional()),
};

export interface SentryConfig {
  readonly dsn: string;
  readonly environment: string;
  readonly release?: string;
}

function sentryConfig(env: {
  SENTRY_DSN?: string | undefined;
  SENTRY_ENVIRONMENT?: string | undefined;
  SENTRY_RELEASE?: string | undefined;
  NODE_ENV?: string | undefined;
}): SentryConfig | null {
  if (!env.SENTRY_DSN) return null;
  return {
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV ?? "development",
    ...(env.SENTRY_RELEASE && { release: env.SENTRY_RELEASE }),
  };
}

const envSchema = z.object({
  LOG_LEVEL: logLevelSchema,
  ...sentryEnvShape,
  PORT: blankAsUnset(z.coerce.number().int().min(1).max(65_535).default(4000)),
  WEB_ORIGIN: blankAsUnset(z.url().default("http://localhost:3000")),
  AUTH_SECRET: z.string().min(16, "AUTH_SECRET must be set (openssl rand -base64 32)"),
  // Read by @akonta/db's getPrisma(); checked here so a missing URL fails the boot.
  DATABASE_URL: z.string().min(1, "DATABASE_URL must point at PostgreSQL"),
  PAYSTACK_KEY_ENCRYPTION_KEY: z
    .string()
    .min(1, "PAYSTACK_KEY_ENCRYPTION_KEY must be set (openssl rand -base64 32)")
    .transform((value, ctx) => {
      try {
        return parseEncryptionKey(value);
      } catch (error) {
        ctx.addIssue({ code: "custom", message: (error as Error).message });
        return z.NEVER;
      }
    }),
  /** Where Paystack returns the payer after checkout. Defaults to the web dashboard. */
  PAYSTACK_CALLBACK_URL: blankAsUnset(z.url({ protocol: /^https?$/ }).optional()),
  /** The API's public origin, used to build the webhook URL merchants give Paystack. */
  API_PUBLIC_URL: blankAsUnset(z.url({ protocol: /^https?$/ }).optional()),
  /**
   * Where Paystack's API lives. Only ever changed to point at a local stub (the end-to-end
   * tests); defaults to https://api.paystack.co.
   */
  PAYSTACK_BASE_URL: serviceOrigin("PAYSTACK_BASE_URL"),
  /** Redis for the job queue that posts webhook events to the ledger. */
  REDIS_URL: blankAsUnset(
    z
      .url({ protocol: /^rediss?$/, error: "REDIS_URL must be a redis:// or rediss:// URL" })
      .default("redis://localhost:6379"),
  ),
  /** Turns on the chat endpoint. Without it the API runs, and /v1/chat answers 503. */
  ANTHROPIC_API_KEY: blankAsUnset(
    z.string().startsWith("sk-ant-", "ANTHROPIC_API_KEY must start with sk-ant-").optional(),
  ),
  /**
   * Where the Anthropic API lives. Only ever changed to point at a local stub (the end-to-end
   * tests); defaults to https://api.anthropic.com.
   */
  ANTHROPIC_BASE_URL: serviceOrigin("ANTHROPIC_BASE_URL"),
  ANTHROPIC_MODEL: blankAsUnset(
    z
      .string()
      .regex(/^[a-z0-9][a-z0-9.:@_-]*$/i, "ANTHROPIC_MODEL must be a model id")
      .default("claude-sonnet-4-5"),
  ),
  /** Model calls one chat answer may take; each tool round trip is one. */
  AGENT_MAX_STEPS: blankAsUnset(z.coerce.number().int().min(1).max(20).default(6)),
  /** Wall-clock budget for one chat answer, in milliseconds. */
  AGENT_TIMEOUT_MS: blankAsUnset(z.coerce.number().int().min(1_000).max(300_000).default(45_000)),
  /** Chat questions one business may ask per minute. */
  CHAT_RATE_LIMIT: blankAsUnset(z.coerce.number().int().min(1).max(1_000).default(DEFAULT_CHAT_LIMIT_PER_MINUTE)),
  /** Paystack deliveries one business's webhook URL accepts per minute. */
  WEBHOOK_RATE_LIMIT: blankAsUnset(
    z.coerce.number().int().min(10).max(100_000).default(DEFAULT_WEBHOOK_LIMIT_PER_MINUTE),
  ),
});

/** The shortest AUTH_SECRET a production API accepts: 32 characters, what `openssl rand -base64 24` gives. */
export const MIN_PRODUCTION_AUTH_SECRET_LENGTH = 32;

/** True for an https URL, or for any URL on this machine (Docker Compose, the end-to-end tests). */
function isHttpsOrLoopback(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" || LOOPBACK_HOSTS.has(url.hostname);
}

/**
 * What a production API (NODE_ENV=production) must not start with, as one message per problem.
 * Development stays permissive; in production a guessable signing secret would let anyone mint
 * service tokens for any user, and a plain-http public origin would send session-bound traffic
 * and Paystack's webhooks across the internet in clear text.
 */
export function productionConfigProblems(env: {
  NODE_ENV?: string | undefined;
  AUTH_SECRET: string;
  WEB_ORIGIN: string;
  API_PUBLIC_URL?: string | undefined;
  PAYSTACK_CALLBACK_URL?: string | undefined;
}): string[] {
  if (env.NODE_ENV !== "production") return [];
  const problems: string[] = [];
  if (env.AUTH_SECRET.length < MIN_PRODUCTION_AUTH_SECRET_LENGTH) {
    problems.push(
      `AUTH_SECRET must be at least ${MIN_PRODUCTION_AUTH_SECRET_LENGTH} characters in production (openssl rand -base64 32)`,
    );
  }
  const urls = { WEB_ORIGIN: env.WEB_ORIGIN, API_PUBLIC_URL: env.API_PUBLIC_URL, PAYSTACK_CALLBACK_URL: env.PAYSTACK_CALLBACK_URL };
  for (const [name, value] of Object.entries(urls)) {
    if (value !== undefined && !isHttpsOrLoopback(value)) {
      problems.push(`${name} must use https in production unless it points at localhost`);
    }
  }
  return problems;
}

/**
 * `FOO=` in a .env file means "not set", not "set to the empty string". Docker Compose passes
 * `${FOO:-}` the same way, so every optional variable goes through this.
 */
function blankAsUnset<S extends z.ZodType>(schema: S) {
  return z.preprocess((value) => (value === "" ? undefined : value), schema);
}

/** {@link envSchema} plus the production-only rules. */
const apiEnvSchema = envSchema.superRefine((env, ctx) => {
  for (const message of productionConfigProblems(env)) ctx.addIssue({ code: "custom", message });
});

export interface ApiConfig {
  readonly logLevel: LogLevel;
  /** Where unexpected errors are reported; null when SENTRY_DSN is not set. */
  readonly sentry: SentryConfig | null;
  readonly port: number;
  /** The web app's origin: allowed by CORS. */
  readonly webOrigin: string;
  /** HMAC key for verifying service tokens from the web app. */
  readonly serviceTokenKey: Uint8Array;
  /** Seals each business's Paystack secret key at rest. */
  readonly paystackKeyEncryptionKey: Buffer;
  /** Paystack sends payers here after checkout, adding `?reference=…`. */
  readonly paystackCallbackUrl: string;
  /**
   * Paystack sends customers here after they pay an invoice. A public page: unlike
   * `paystackCallbackUrl`, which the owner returns to, the visitor has no account.
   */
  readonly invoiceCallbackUrl: string;
  /**
   * Where the outside world reaches this API, without a trailing slash. Paystack must be able
   * to reach it, so in development it is usually a tunnel (ngrok, cloudflared).
   */
  readonly publicUrl: string;
  /** Paystack's API origin, without a trailing slash; a local stub only in end-to-end tests. */
  readonly paystackBaseUrl: string;
  /** Where the Paystack event queue lives. */
  readonly redisUrl: string;
  /** The finance agent behind /v1/chat; null when ANTHROPIC_API_KEY is not set. */
  readonly chat: ChatConfig | null;
  /** Requests per minute, counted in Redis so every API instance shares them. */
  readonly rateLimits: RateLimitsConfig;
}

export interface RateLimitsConfig {
  /** Chat questions per business. */
  readonly chatPerMinute: number;
  /** Paystack webhook deliveries per business URL. */
  readonly webhookPerMinute: number;
}

/** The Anthropic API's public origin. */
export const ANTHROPIC_BASE_URL = "https://api.anthropic.com";

export interface ChatConfig {
  readonly anthropicApiKey: string;
  /** The Anthropic API origin, without a trailing slash; a local stub only in end-to-end tests. */
  readonly anthropicBaseUrl: string;
  readonly model: string;
  readonly maxSteps: number;
  readonly timeoutMs: number;
}

/** @throws Error listing every invalid variable. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const parsed = apiEnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid API environment:\n${z.prettifyError(parsed.error)}`);
  }
  const {
    LOG_LEVEL,
    PORT,
    WEB_ORIGIN,
    AUTH_SECRET,
    PAYSTACK_KEY_ENCRYPTION_KEY,
    PAYSTACK_CALLBACK_URL,
    API_PUBLIC_URL,
    PAYSTACK_BASE_URL: paystackBaseUrl,
    REDIS_URL,
    ANTHROPIC_API_KEY,
    ANTHROPIC_BASE_URL: anthropicBaseUrl,
    ANTHROPIC_MODEL,
    AGENT_MAX_STEPS,
    AGENT_TIMEOUT_MS,
    CHAT_RATE_LIMIT,
    WEBHOOK_RATE_LIMIT,
  } = parsed.data;
  const webOrigin = WEB_ORIGIN.replace(/\/+$/, "");
  return {
    logLevel: LOG_LEVEL,
    sentry: sentryConfig(parsed.data),
    port: PORT,
    webOrigin,
    serviceTokenKey: deriveServiceTokenKey(AUTH_SECRET),
    paystackKeyEncryptionKey: PAYSTACK_KEY_ENCRYPTION_KEY,
    paystackCallbackUrl: PAYSTACK_CALLBACK_URL ?? `${webOrigin}/dashboard`,
    invoiceCallbackUrl: `${webOrigin}/payment-complete`,
    publicUrl: (API_PUBLIC_URL ?? `http://localhost:${PORT}`).replace(/\/+$/, ""),
    paystackBaseUrl: paystackBaseUrl ?? PAYSTACK_BASE_URL,
    redisUrl: REDIS_URL,
    chat: ANTHROPIC_API_KEY
      ? {
          anthropicApiKey: ANTHROPIC_API_KEY,
          anthropicBaseUrl: anthropicBaseUrl ?? ANTHROPIC_BASE_URL,
          model: ANTHROPIC_MODEL,
          maxSteps: AGENT_MAX_STEPS,
          timeoutMs: AGENT_TIMEOUT_MS,
        }
      : null,
    rateLimits: { chatPerMinute: CHAT_RATE_LIMIT, webhookPerMinute: WEBHOOK_RATE_LIMIT },
  };
}

/** Five space-separated cron fields (minute hour day month weekday), e.g. "0 6 * * *". */
const CRON_PATTERN = /^\s*(\S+\s+){4}\S+\s*$/;

const workerEnvSchema = z.object({
  LOG_LEVEL: logLevelSchema,
  ...sentryEnvShape,
  DATABASE_URL: envSchema.shape.DATABASE_URL,
  REDIS_URL: envSchema.shape.REDIS_URL,
  /** Jobs the worker runs at once. */
  WORKER_CONCURRENCY: blankAsUnset(z.coerce.number().int().min(1).max(50).default(5)),
  /** Unseals Paystack keys for reconciliation. Optional: without it, reconciliation is off. */
  PAYSTACK_KEY_ENCRYPTION_KEY: blankAsUnset(envSchema.shape.PAYSTACK_KEY_ENCRYPTION_KEY.optional()),
  /** Where reconciliation calls Paystack; see the API's PAYSTACK_BASE_URL. */
  PAYSTACK_BASE_URL: envSchema.shape.PAYSTACK_BASE_URL,
  /** When the daily reconciliation runs, in Africa/Accra time. */
  RECONCILIATION_CRON: blankAsUnset(
    z.string().regex(CRON_PATTERN, "RECONCILIATION_CRON must have five cron fields, e.g. \"0 6 * * *\"").default("0 6 * * *"),
  ),
  /** How many days of settlements each run compares. */
  RECONCILIATION_DAYS: blankAsUnset(z.coerce.number().int().min(1).max(90).default(14)),
});

export interface WorkerConfig {
  readonly logLevel: LogLevel;
  /** Where failed jobs are reported; null when SENTRY_DSN is not set. */
  readonly sentry: SentryConfig | null;
  readonly redisUrl: string;
  readonly concurrency: number;
  /** Comparing Paystack settlements with the ledger; null when the encryption key is not set. */
  readonly reconciliation: ReconciliationConfig | null;
}

export interface ReconciliationConfig {
  readonly paystackKeyEncryptionKey: Buffer;
  /** Paystack's API origin, without a trailing slash. */
  readonly paystackBaseUrl: string;
  /** Cron pattern, evaluated in Africa/Accra. */
  readonly cron: string;
  readonly periodDays: number;
}

/**
 * Environment for the worker (src/worker.ts). Posting payments never verifies service tokens
 * or Paystack keys, so unlike the API it does not need AUTH_SECRET; it needs the encryption key
 * only to reconcile, which calls Paystack as each business.
 *
 * @throws Error listing every invalid variable.
 */
export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const parsed = workerEnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid worker environment:\n${z.prettifyError(parsed.error)}`);
  }
  const {
    LOG_LEVEL,
    REDIS_URL,
    WORKER_CONCURRENCY,
    PAYSTACK_KEY_ENCRYPTION_KEY,
    PAYSTACK_BASE_URL: paystackBaseUrl,
    RECONCILIATION_CRON,
    RECONCILIATION_DAYS,
  } = parsed.data;
  return {
    logLevel: LOG_LEVEL,
    sentry: sentryConfig(parsed.data),
    redisUrl: REDIS_URL,
    concurrency: WORKER_CONCURRENCY,
    reconciliation: PAYSTACK_KEY_ENCRYPTION_KEY
      ? {
          paystackKeyEncryptionKey: PAYSTACK_KEY_ENCRYPTION_KEY,
          paystackBaseUrl: paystackBaseUrl ?? PAYSTACK_BASE_URL,
          cron: RECONCILIATION_CRON.trim().replace(/\s+/g, " "),
          periodDays: RECONCILIATION_DAYS,
        }
      : null,
  };
}
