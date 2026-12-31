import type { ErrorRequestHandler, RequestHandler } from "express";
import { z } from "zod";
import { reportRequestError, requestLogger } from "../observability/request-context.js";

/**
 * Every error response has the same shape, so the web app can handle them uniformly:
 * `{ "error": { "code": "VALIDATION_FAILED", "message": "…", "details": … } }`.
 */
export interface ErrorBody {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details?: unknown;
  };
}

/** An error that knows its HTTP status. Throw it from a handler; {@link errorHandler} renders it. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

/** 400 with the Zod issues flattened per field, for a body that failed validation. */
export function validationError(error: z.ZodError): HttpError {
  return new HttpError(400, "VALIDATION_FAILED", "The request is invalid.", z.flattenError(error));
}

/** Parses `input` with `schema` or throws a 400 {@link HttpError}. */
export function parseOrThrow<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) throw validationError(result.error);
  return result.data;
}

/** Final 404 for unmatched routes, in the standard error shape. */
export const notFoundHandler: RequestHandler = (req, res) => {
  const body: ErrorBody = {
    error: { code: "NOT_FOUND", message: `No route for ${req.method} ${req.path}` },
  };
  res.status(404).json(body);
};

/**
 * Renders thrown errors. Known errors keep their status and code; anything else is logged
 * and becomes a generic 500, so stack traces and internal messages never reach clients.
 */
export const errorHandler: ErrorRequestHandler = (error: unknown, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  const httpError = toHttpError(error);
  // Deliberate HttpErrors (e.g. an upstream outage mapped to 503) were handled already;
  // only surprises deserve a stack trace in the logs.
  if (!(error instanceof HttpError) && httpError.status >= 500) {
    requestLogger(res).error({ err: error, method: req.method }, "Unhandled error");
    reportRequestError(res, error);
  }

  const body: ErrorBody = {
    error: {
      code: httpError.code,
      message: httpError.message,
      ...(httpError.details !== undefined && { details: httpError.details }),
    },
  };
  res.status(httpError.status).json(body);
};

function toHttpError(error: unknown): HttpError {
  if (error instanceof HttpError) return error;
  // express.json() raises these for malformed or oversized bodies.
  if (isBodyParserError(error)) {
    return error.type === "entity.too.large"
      ? new HttpError(413, "PAYLOAD_TOO_LARGE", "The request body is too large.")
      : new HttpError(400, "MALFORMED_BODY", "The request body is not valid JSON.");
  }
  return new HttpError(500, "INTERNAL_ERROR", "Something went wrong on our side.");
}

function isBodyParserError(error: unknown): error is { type: string; status: number } {
  return (
    typeof error === "object" &&
    error !== null &&
    "type" in error &&
    typeof error.type === "string" &&
    error.type.startsWith("entity.")
  );
}
