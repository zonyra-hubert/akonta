import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { HttpError, errorHandler, notFoundHandler, parseOrThrow } from "./errors.js";

function appThrowing(error: unknown) {
  const app = express();
  app.use(express.json({ limit: "1kb" }));
  app.post("/boom", () => {
    throw error;
  });
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("errorHandler", () => {
  it("renders an HttpError with its status, code and details", async () => {
    const app = appThrowing(new HttpError(409, "CONFLICT", "Already there.", { id: "x" }));
    const response = await request(app).post("/boom");
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: { code: "CONFLICT", message: "Already there.", details: { id: "x" } } });
  });

  it("hides unexpected errors behind a generic 500 and logs them", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = appThrowing(new Error("db password is hunter2"));
    const response = await request(app).post("/boom");
    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: { code: "INTERNAL_ERROR", message: "Something went wrong on our side." } });
    expect(JSON.stringify(response.body)).not.toContain("hunter2");
    expect(log).toHaveBeenCalledOnce();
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
