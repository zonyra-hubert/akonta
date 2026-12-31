import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { REDACTED, createLogger, silentLogger, type LogLevel } from "./logger.js";

/** A logger writing into an array of parsed lines. */
function capture(level?: LogLevel) {
  const lines: Record<string, unknown>[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, done) {
      for (const line of chunk.toString("utf8").split("\n")) if (line) lines.push(JSON.parse(line));
      done();
    },
  });
  return { log: createLogger({ service: "akonta-test", destination, ...(level && { level }) }), lines };
}

describe("createLogger", () => {
  it("writes one JSON object per line with a level name, an ISO time and the service", () => {
    const { log, lines } = capture();
    log.info({ businessId: "biz_1" }, "Opened the books");

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: "info",
      service: "akonta-test",
      businessId: "biz_1",
      msg: "Opened the books",
    });
    expect(new Date(lines[0]!.time as string).toISOString()).toBe(lines[0]!.time);
  });

  it("drops lines below its level", () => {
    const { log, lines } = capture("warn");
    log.info("routine");
    log.warn("odd");
    log.error("bad");
    expect(lines.map((line) => line.level)).toEqual(["warn", "error"]);
  });

  it("serialises errors under err with their type, message and stack", () => {
    const { log, lines } = capture();
    log.error({ err: new TypeError("boom") }, "Failed");
    expect(lines[0]!.err).toMatchObject({ type: "TypeError", message: "boom" });
    expect((lines[0]!.err as { stack: string }).stack).toContain("TypeError: boom");
  });

  it("redacts secrets at the top level and one level down", () => {
    const { log, lines } = capture();
    log.info(
      {
        authorization: "Bearer abc",
        config: { secretKey: "sk_test_123", anthropicApiKey: "sk-ant-xyz", port: 4000 },
        req: { headers: { authorization: "Bearer def", cookie: "session=1", "x-paystack-signature": "f00" } },
      },
      "Careless",
    );
    const line = lines[0]!;
    expect(line.authorization).toBe(REDACTED);
    expect(line.config).toEqual({ secretKey: REDACTED, anthropicApiKey: REDACTED, port: 4000 });
    expect((line.req as { headers: unknown }).headers).toEqual({
      authorization: REDACTED,
      cookie: REDACTED,
      "x-paystack-signature": REDACTED,
    });
    expect(JSON.stringify(line)).not.toMatch(/sk_test_123|sk-ant-xyz|Bearer|f00/);
  });

  it("carries bound fields into child loggers", () => {
    const { log, lines } = capture();
    log.child({ requestId: "req-1" }).warn("Slow");
    expect(lines[0]).toMatchObject({ requestId: "req-1", service: "akonta-test", msg: "Slow" });
  });
});

describe("silentLogger", () => {
  it("logs nothing at any level", () => {
    const log = silentLogger();
    expect(log.level).toBe("silent");
    expect(log.isLevelEnabled("fatal")).toBe(false);
  });
});
