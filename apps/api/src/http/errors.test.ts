import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { requestContext } from "../observability/request-context.js";
import { captureLogs } from "../testing/logs.js";
import { recordingReporter } from "../testing/reporter.js";
import { HttpError, errorHandler, notFoundHandler, parseOrThrow } from "./errors.js";

function appThrowing(error: unknown, logs = captureLogs(), reporter = recordingReporter()) {
  const app = express();
  app.use(requestContext({ logger: logs.logger, reporter }));
  app.use(express.json({ limit: "1kb" }));
  app.post("/boom", () => {
    throw error;
  });
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

describe("errorHandler", () => {
  it("renders an HttpError with its status, code and details", async () => {
    const app = appThrowing(new HttpError(409, "CONFLICT", "Already there.", { id: "x" }));
    const response = await request(app).post("/boom");
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: { code: "CONFLICT", message: "Already there.", details: { id: "x" } } });
  });

  it("hides unexpected errors behind a generic 500 and logs them with the request id", async () => {
    const logs = captureLogs();
    const app = appThrowing(new Error("db password is hunter2"), logs);
    const response = await request(app).post("/boom");
    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: { code: "INTERNAL_ERROR", message: "Something went wrong on our side." } });
    expect(JSON.stringify(response.body)).not.toContain("hunter2");
    const errors = logs.lines.filter((line) => line.level === "error");
    expect(errors).toEqual([
      expect.objectContaining({
        msg: "Unhandled error",
        requestId: response.get("X-Request-Id"),
        err: expect.objectContaining({ message: "db password is hunter2" }),
      }),
    ]);
  });

  it("reports unexpected errors with the request id, and nothing else", async () => {
    const reporter = recordingReporter();
    const error = new Error("surprise");
    const response = await request(appThrowing(error, captureLogs(), reporter)).post("/boom");
    expect(reporter.reports).toEqual([{ error, context: { requestId: response.get("X-Request-Id") } }]);
  });

  it("reports neither deliberate HttpErrors nor bad requests", async () => {
    const reporter = recordingReporter();
    await request(appThrowing(new HttpError(503, "PAYSTACK_UNAVAILABLE", "Down."), captureLogs(), reporter)).post("/boom");
    await request(appThrowing(new Error("unused"), captureLogs(), reporter))
      .post("/boom")
      .set("Content-Type", "application/json")
      .send("{not json");
    expect(reporter.reports).toEqual([]);
  });

  it("does not log deliberate HttpErrors as errors", async () => {
    const logs = captureLogs();
    await request(appThrowing(new HttpError(503, "PAYSTACK_UNAVAILABLE", "Down."), logs)).post("/boom");
    expect(logs.lines.filter((line) => line.level === "error")).toEqual([]);
  });

  it("turns malformed JSON into a 400", async () => {
    const app = appThrowing(new Error("unreachable"));
    const response = await request(app).post("/boom").set("Content-Type", "application/json").send("{not json");
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("MALFORMED_BODY");
  });

  it("turns oversized bodies into a 413", async () => {
    const app = appThrowing(new Error("unreachable"));
    const response = await request(app)
      .post("/boom")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ blob: "x".repeat(2_000) }));
    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe("PAYLOAD_TOO_LARGE");
  });
});

describe("notFoundHandler", () => {
  it("answers unknown routes with a JSON 404", async () => {
    const response = await request(appThrowing(null)).get("/nowhere");
    expect(response.status).toBe(404);
    expect(response.body.error).toEqual({ code: "NOT_FOUND", message: "No route for GET /nowhere" });
  });
});

describe("parseOrThrow", () => {
  const schema = z.object({ amount: z.number().int() });

  it("returns parsed data", () => {
    expect(parseOrThrow(schema, { amount: 5 })).toEqual({ amount: 5 });
  });

  it("throws a 400 with per-field details", () => {
    try {
      parseOrThrow(schema, { amount: 1.5 });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect(error).toMatchObject({ status: 400, code: "VALIDATION_FAILED" });
      expect((error as HttpError).details).toMatchObject({ fieldErrors: { amount: expect.any(Array) } });
    }
  });
});
