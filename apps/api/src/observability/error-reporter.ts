import * as Sentry from "@sentry/node";
import type { ErrorEvent, NodeOptions } from "@sentry/node";

/** What we know about where an error happened. Ids only: never amounts, names or messages. */
export interface ErrorContext {
  readonly requestId?: string;
  readonly businessId?: string;
  /** Short, searchable labels, e.g. `{ job: "reconciliation" }`. */
  readonly tags?: Readonly<Record<string, string>>;
}

/**
 * Where unexpected errors are sent for someone to look at: Sentry in production, nothing when
 * no DSN is configured. Only surprises go here; refusals we expect (bad signatures, rate limits,
 * validation) are logged, not reported.
 */
export interface ErrorReporter {
  capture(error: unknown, context?: ErrorContext): void;
  /** Sends what is queued; call before the process exits. Resolves false on timeout. */
  flush(timeoutMs?: number): Promise<boolean>;
}

/** Reports nothing: the default without SENTRY_DSN, and in tests. */
export const noopReporter: ErrorReporter = {
  capture: () => {},
  flush: async () => true,
};

export interface SentrySettings {
  readonly dsn: string;
  /** e.g. production, staging, development. */
  readonly environment: string;
  /** The deployed version (a git sha or tag), so errors group by release. */
  readonly release?: string;
  /** Overrides how events are sent; tests capture them instead. */
  readonly transport?: NodeOptions["transport"];
}

/** Request headers worth keeping on an event: they help debugging and identify no one. */
const SAFE_HEADERS = new Set(["content-type", "content-length", "user-agent", "x-request-id"]);

/**
 * Strips what Akonta must not send to a third party: request bodies (a chat question, a
 * Paystack event with customer emails and amounts), cookies, the query string, auth and
 * signature headers, and the caller's IP. What is left (the error, its stack, the route,
 * request and business ids) is enough to find and fix the bug.
 */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    const { headers } = event.request;
    event.request = {
      ...(event.request.method && { method: event.request.method }),
      // The path alone: the query string can carry references and emails.
      ...(event.request.url && { url: event.request.url.split("?")[0] }),
      ...(headers && {
        headers: Object.fromEntries(Object.entries(headers).filter(([name]) => SAFE_HEADERS.has(name.toLowerCase()))),
      }),
    };
  }
  if (event.user) {
    const { id } = event.user;
    event.user = id === undefined ? undefined : { id };
  }
  return event;
}

/**
 * Starts the Sentry SDK and returns a reporter backed by it. Call once per process, as early as
 * possible. The SDK is told to collect no user info, cookies, bodies or query strings and only
 * the safe headers, and every event still passes through {@link scrubEvent} before it leaves.
 */
export function createSentryReporter({ dsn, environment, release, transport }: SentrySettings): ErrorReporter {
  Sentry.init({
    dsn,
    environment,
    ...(release && { release }),
    ...(transport && { transport }),
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: { allow: [...SAFE_HEADERS] }, response: false },
      httpBodies: [],
      urlQueryParams: false,
    },
    // Errors only: performance tracing would need the SDK loaded before Express itself.
    tracesSampleRate: 0,
    beforeSend: (event) => scrubEvent(event),
  });
  return {
    capture(error, context = {}) {
      Sentry.withScope((scope) => {
        if (context.requestId) scope.setTag("request_id", context.requestId);
        if (context.businessId) scope.setTag("business_id", context.businessId);
        for (const [name, value] of Object.entries(context.tags ?? {})) scope.setTag(name, value);
        Sentry.captureException(error);
      });
    },
    flush: (timeoutMs = 2_000) => Sentry.flush(timeoutMs),
  };
}
