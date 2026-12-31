import { Writable } from "node:stream";
import { createLogger, type Logger, type LogLevel } from "../observability/logger.js";

export type LogLine = Record<string, unknown> & { level: string; msg?: string };

/** A real logger whose lines are parsed into `lines`, for tests that check what was logged. */
export function captureLogs(level: LogLevel = "trace"): { logger: Logger; lines: LogLine[] } {
  const lines: LogLine[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, done) {
      for (const line of chunk.toString("utf8").split("\n")) if (line) lines.push(JSON.parse(line) as LogLine);
      done();
    },
  });
  return { logger: createLogger({ service: "akonta-test", level, destination }), lines };
}
