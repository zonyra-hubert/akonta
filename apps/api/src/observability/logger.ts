import { pino, type DestinationStream, type Logger, type LoggerOptions } from "pino";

export type { Logger } from "pino";

/** pino's levels, most to least severe; `silent` turns logging off (tests). */
export const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** What a redacted value is replaced with, so a reader can tell it was there. */
export const REDACTED = "[redacted]";

/**
 * Fields blanked wherever a log line carries them, one level deep. Secrets should never be
 * logged in the first place; this is the net under that rule, for the day someone logs a whole
 * request or config object by mistake.
 */
export const REDACTED_PATHS: readonly string[] = [
  "authorization",
  "cookie",
  "password",
  "secretKey",
  "apiKey",
  "token",
  "signature",
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["x-paystack-signature"]',
  "*.authorization",
  "*.cookie",
  "*.password",
  "*.secretKey",
  "*.apiKey",
  "*.anthropicApiKey",
  "*.token",
  "*.signature",
];

export interface LoggerSettings {
  /** Names the process in every line, e.g. `akonta-api` or `akonta-worker`. */
  readonly service: string;
  readonly level?: LogLevel;
  /** Where lines go. Defaults to stdout; tests pass a stream they can read back. */
  readonly destination?: DestinationStream;
}

/**
 * A structured logger: one JSON object per line on stdout, with an ISO timestamp, a level name
 * (`"level":"error"`, not pino's number), the service name and any fields passed in. Log
 * platforms index those fields, so `log.error({ err, businessId }, "…")` can be searched by
 * business without parsing prose. Errors go under `err` and are serialised with their stack.
 *
 * For readable output in development, pipe it through `pnpm dlx pino-pretty`.
 */
export function createLogger({ service, level = "info", destination }: LoggerSettings): Logger {
  const options: LoggerOptions = {
    level,
    base: { service },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    redact: { paths: [...REDACTED_PATHS], censor: REDACTED },
    serializers: { err: pino.stdSerializers.err },
  };
  return destination ? pino(options, destination) : pino(options);
}

/** A logger that drops everything: the default where no output is wanted (tests). */
export function silentLogger(): Logger {
  return createLogger({ service: "silent", level: "silent" });
}
