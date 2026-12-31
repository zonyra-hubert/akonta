import { randomUUID } from "node:crypto";
import type { RequestHandler, Response } from "express";
import { noopReporter, type ErrorReporter } from "./error-reporter.js";
import { createLogger, type Logger } from "./logger.js";

/** The header a request id arrives in and is echoed back in. */
export const REQUEST_ID_HEADER = "X-Request-Id";

/**
 * A caller-supplied id is kept only if it looks like an id: a proxy's or the web app's id lets
 * one request be followed across services, but an arbitrary string would let anyone write
 * whatever they like into our logs.
 */
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

declare global {
  // Express's own augmentation point: types res.locals.log in every handler.
  namespace Express {
    interface Locals {
      /** This request's logger: every line carries its `requestId`. */
      log?: Logger;
      requestId?: string;
      /** Sends an unexpected error to the error reporter, tagged with this request. */
      reportError?: (error: unknown) => void;
    }
  }
}

/** The incoming id if it is acceptable, otherwise a fresh UUID. */
export function requestIdFrom(header: string | undefined): string {
  return header && REQUEST_ID_PATTERN.test(header) ? header : randomUUID();
}

export interface RequestContextOptions {
  readonly logger: Logger;
  /** Where unexpected errors go (Sentry). Reports nothing unless given. */
  readonly reporter?: ErrorReporter;
  /** Paths answered without an access log line, e.g. a health check polled every few seconds. */
  readonly quietPaths?: readonly string[];
}

/**
 * Gives every request an id and a logger bound to it, echoes the id in `X-Request-Id`, and
 * writes one access log line when the response finishes (or the client goes away): method,
 * path without its query string, status and duration. Server errors are logged at `warn`
 * (their cause is logged at `error` by whoever handled it), everything else at `info`.
 *
 * Mount it first, so even requests refused by later middleware are logged.
 */
export function requestContext({ logger, reporter = noopReporter, quietPaths = [] }: RequestContextOptions): RequestHandler {
  const quiet = new Set(quietPaths);
  return (req, res, next) => {
    const requestId = requestIdFrom(req.get(REQUEST_ID_HEADER));
    const log = logger.child({ requestId });
    res.locals.requestId = requestId;
    res.locals.log = log;
    // The business is read when the error happens: authentication runs after this middleware.
    res.locals.reportError = (error) => {
      const businessId = res.locals.auth?.businessId ?? undefined;
      reporter.capture(error, { requestId, ...(businessId && { businessId }) });
    };
    res.setHeader(REQUEST_ID_HEADER, requestId);

    const startedAt = process.hrtime.bigint();
    // The query string can carry references and emails; the path is enough to find the route.
    const path = req.originalUrl.split("?")[0] ?? req.originalUrl;
    let logged = false;
    const done = () => {
      if (logged || quiet.has(path)) return;
      logged = true;
      const durationMs = Number((process.hrtime.bigint() - startedAt) / 1_000n) / 1_000;
      const fields = {
        method: req.method,
        path,
        status: res.statusCode,
        durationMs,
        // A response cut off before it finished: the client left or the connection broke.
        ...(!res.writableFinished && { aborted: true }),
      };
      if (res.statusCode >= 500) log.warn(fields, "Request failed");
      else log.info(fields, "Request handled");
    };
    res.on("finish", done);
    res.on("close", done);
    next();
  };
}

/** Reports an unexpected error for this request; a no-op outside {@link requestContext}. */
export function reportRequestError(res: Response, error: unknown): void {
  res.locals.reportError?.(error);
}

let fallbackLogger: Logger | undefined;

/**
 * The logger for this request. Handlers outside {@link requestContext} (middleware mounted on
 * its own in a test) get a plain stdout logger, so an error is never dropped for want of one.
 */
export function requestLogger(res: Response): Logger {
  return res.locals.log ?? (fallbackLogger ??= createLogger({ service: "akonta-api" }));
}
