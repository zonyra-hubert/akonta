import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { captureLogs } from "../testing/logs.js";
import { REQUEST_ID_HEADER, requestContext, requestIdFrom, requestLogger } from "./request-context.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function setup(quietPaths?: string[]) {
  const { logger, lines } = captureLogs();
  const app = express();
  app.use(requestContext({ logger, ...(quietPaths && { quietPaths }) }));
  app.get("/ok", (_req, res) => {
    requestLogger(res).info({ step: "inside" }, "Working");
    res.json({ requestId: res.locals.requestId });
  });
  app.get("/broken", (_req, res) => void res.status(503).end());
  app.get("/health", (_req, res) => void res.end());
  return { app, lines };
}

describe("requestIdFrom", () => {
  it("keeps an id-shaped header and replaces anything else with a UUID", () => {
    expect(requestIdFrom("web-1a2b3c4d")).toBe("web-1a2b3c4d");
    expect(requestIdFrom(undefined)).toMatch(UUID);
    expect(requestIdFrom("short")).toMatch(UUID);
    expect(requestIdFrom("has spaces and\nnewlines")).toMatch(UUID);
    expect(requestIdFrom("x".repeat(129))).toMatch(UUID);
  });
});

describe("requestContext", () => {
  it("gives each request an id, echoes it and binds it to every line logged for the request", async () => {
    const { app, lines } = setup();
    const response = await request(app).get("/ok?email=ama@example.com");

    const requestId = response.get(REQUEST_ID_HEADER);
    expect(requestId).toMatch(UUID);
    expect(response.body).toEqual({ requestId });
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ requestId, step: "inside", msg: "Working" });
    expect(lines[1]).toMatchObject({
      level: "info",
      requestId,
      method: "GET",
      path: "/ok",
      status: 200,
      msg: "Request handled",
    });
    expect(lines[1]!.durationMs).toEqual(expect.any(Number));
    // The query string never reaches the logs.
    expect(JSON.stringify(lines)).not.toContain("ama@example.com");
  });

  it("keeps a valid incoming request id so one request can be followed across services", async () => {
    const { app, lines } = setup();
    const response = await request(app).get("/ok").set(REQUEST_ID_HEADER, "web-req-0001");
    expect(response.get(REQUEST_ID_HEADER)).toBe("web-req-0001");
    expect(lines.every((line) => line.requestId === "web-req-0001")).toBe(true);
  });

  it("gives concurrent requests different ids", async () => {
    const { app } = setup();
    const [a, b] = await Promise.all([request(app).get("/ok"), request(app).get("/ok")]);
    expect(a.get(REQUEST_ID_HEADER)).not.toBe(b.get(REQUEST_ID_HEADER));
  });

  it("logs server errors at warn", async () => {
    const { app, lines } = setup();
    await request(app).get("/broken");
    expect(lines).toEqual([expect.objectContaining({ level: "warn", status: 503, msg: "Request failed" })]);
  });

  it("writes no access line for quiet paths, but still sets the id", async () => {
    const { app, lines } = setup(["/health"]);
    const response = await request(app).get("/health");
    expect(response.get(REQUEST_ID_HEADER)).toMatch(UUID);
    expect(lines).toEqual([]);
  });
});
