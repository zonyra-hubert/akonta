import type { Response } from "express";

/** Media type for newline-delimited JSON: one complete JSON value per line. */
export const NDJSON_CONTENT_TYPE = "application/x-ndjson; charset=utf-8";

/** Writes events to a streamed response, one JSON object per line. */
export interface NdjsonWriter<T> {
  /**
   * Sends one event straight away. Returns false, and sends nothing, once the response has ended
   * or the client has gone, so callers can stop doing work for nobody.
   */
  write(event: T): boolean;
  /** Ends the response. Safe to call more than once. */
  end(): void;
  /** True once the response has ended or the connection closed. */
  readonly closed: boolean;
}

/**
 * Starts a 200 NDJSON response and sends the headers immediately, so the client knows the request
 * was accepted before the first event exists. After this the status can no longer change: report
 * failures as events.
 *
 * JSON.stringify escapes newlines inside strings, so every event is exactly one line however much
 * text it carries.
 */
export function startNdjson<T>(res: Response): NdjsonWriter<T> {
  res.status(200);
  res.setHeader("Content-Type", NDJSON_CONTENT_TYPE);
  // Each event matters as it happens: no caching, and no buffering in proxies like nginx.
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const isClosed = () => res.writableEnded || res.destroyed;

  return {
    write(event) {
      if (isClosed()) return false;
      res.write(`${JSON.stringify(event)}\n`);
      return true;
    },
    end() {
      if (!isClosed()) res.end();
    },
    get closed() {
      return isClosed();
    },
  };
}
