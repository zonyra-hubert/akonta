import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { checkDatabase } from "./health.js";

describe("checkDatabase", () => {
  it("reports up when the check resolves", async () => {
    await expect(checkDatabase(async () => {})).resolves.toBe("up");
  });

  it("reports down when the check rejects", async () => {
    await expect(
      checkDatabase(async () => {
        throw new Error("connection refused");
      }),
    ).resolves.toBe("down");
  });

  it("reports down when the check hangs past the timeout", async () => {
    const never = () => new Promise<void>(() => {});
    await expect(checkDatabase(never, 10)).resolves.toBe("down");
  });
});

describe("GET /health", () => {
  it("returns 200 ok when the database answers", async () => {
    const app = createApp({ databaseCheck: async () => {} });
    const response = await request(app).get("/health");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok", service: "akonta-api", database: "up" });
  });

  it("returns 503 degraded when the database is down", async () => {
    const app = createApp({
      databaseCheck: async () => {
        throw new Error("down");
      },
    });
    const response = await request(app).get("/health");
    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({ status: "degraded", database: "down" });
  });
});

describe("the /v1 API", () => {
  it("is not mounted without its dependencies", async () => {
    const app = createApp({ databaseCheck: async () => {} });
    const response = await request(app).get("/v1/me");
    expect(response.status).toBe(404);
  });
});
