import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { NDJSON_CONTENT_TYPE, startNdjson } from "./ndjson.js";

/** An app whose only route streams `events` and then ends, reporting what write() returned. */
function appStreaming(events: readonly unknown[], { endTwice = false } = {}) {
  const results: boolean[] = [];
  const app = express();
  app.get("/stream", (_req, res) => {
    const stream = startNdjson<unknown>(res);
    for (const event of events) results.push(stream.write(event));
    stream.end();
    if (endTwice) stream.end();
    results.push(stream.write({ late: true }));
  });
  return { app, results };
}

function lines(text: string): unknown[] {
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line));
}

describe("startNdjson", () => {
  it("sends each event as one JSON line with streaming headers", async () => {
    const { app } = appStreaming([{ type: "a" }, { type: "b", n: 2 }]);
    const response = await request(app).get("/stream");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toBe(NDJSON_CONTENT_TYPE);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["x-accel-buffering"]).toBe("no");
    expect(response.text).toBe('{"type":"a"}\n{"type":"b","n":2}\n');
  });

  it("keeps text with newlines on a single line", async () => {
    const { app } = appStreaming([{ answer: "Line one.\nLine two.\r\nLine three." }]);
    const response = await request(app).get("/stream");

    expect(response.text.split("\n").filter(Boolean)).toHaveLength(1);
    expect(lines(response.text)).toEqual([{ answer: "Line one.\nLine two.\r\nLine three." }]);
  });

  it("refuses to write after the response has ended", async () => {
    const { app, results } = appStreaming([{ type: "a" }]);
    const response = await request(app).get("/stream");

    expect(results).toEqual([true, false]);
    expect(lines(response.text)).toEqual([{ type: "a" }]);
  });

  it("can be ended more than once", async () => {
    const { app } = appStreaming([{ type: "a" }], { endTwice: true });
    expect((await request(app).get("/stream")).status).toBe(200);
  });

  it("sends an empty body when nothing is written", async () => {
    const { app } = appStreaming([]);
    const response = await request(app).get("/stream");
    expect(response.status).toBe(200);
    expect(response.text).toBe("");
  });
});
