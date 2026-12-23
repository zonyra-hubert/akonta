import { describe, expect, it } from "vitest";
import { MAX_QUESTION_LENGTH, formatResultLine, parseRequestLine } from "./protocol.js";

describe("parseRequestLine", () => {
  it("reads a request and trims it", () => {
    expect(parseRequestLine('{"id":" revenue-today ","question":" How much today? "}')).toEqual({
      ok: true,
      request: { id: "revenue-today", question: "How much today?" },
    });
  });

  it("turns a line that is not JSON into an invalid_request result without an id", () => {
    expect(parseRequestLine("not json")).toEqual({
      ok: false,
      result: { id: null, ok: false, error: { code: "invalid_request", message: "the line is not JSON" }, durationMs: 0 },
    });
  });

  it("keeps the id of a request that fails validation, so it can still be matched", () => {
    const parsed = parseRequestLine('{"id":"blank","question":"   "}');
    expect(parsed).toMatchObject({ ok: false, result: { id: "blank", error: { code: "invalid_request" } } });
    if (parsed.ok || parsed.result.ok) throw new Error("expected an error result");
    expect(parsed.result.error.message).toContain("question");
  });

  it("rejects unknown fields and overlong questions", () => {
    expect(parseRequestLine('{"id":"x","question":"q","history":[]}')).toMatchObject({ ok: false, result: { id: "x" } });
    const long = JSON.stringify({ id: "x", question: "a".repeat(MAX_QUESTION_LENGTH + 1) });
    expect(parseRequestLine(long)).toMatchObject({ ok: false, result: { id: "x" } });
  });

  it("does not echo an id that is not a usable string", () => {
    expect(parseRequestLine('{"id":42,"question":"q"}')).toMatchObject({ ok: false, result: { id: null } });
    expect(parseRequestLine("[]")).toMatchObject({ ok: false, result: { id: null } });
  });
});

describe("formatResultLine", () => {
  it("writes one JSON object per line", () => {
    const line = formatResultLine({ id: null, ok: false, error: { code: "internal", message: "a\nb" }, durationMs: 3 });
    expect(line.endsWith("\n")).toBe(true);
    expect(line.slice(0, -1)).not.toContain("\n");
    expect(JSON.parse(line)).toMatchObject({ error: { message: "a\nb" } });
  });
});
