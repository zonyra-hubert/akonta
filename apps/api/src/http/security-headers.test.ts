import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { bearerFor } from "../testing/auth.js";
import { createTestApi } from "../testing/app.js";
import { HSTS_HEADER, SECURITY_HEADERS } from "./security-headers.js";

function expectSecurityHeaders(headers: Record<string, unknown>): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    expect(headers[name.toLowerCase()], name).toBe(value);
  }
}

describe("security headers", () => {
  it("are set on a successful answer", async () => {
    const response = await request(createApp({ databaseCheck: async () => {} })).get("/health");
    expect(response.status).toBe(200);
    expectSecurityHeaders(response.headers);
  });

  it("are set on a 404 and on a rejected request", async () => {
    const { app } = createTestApi();
    const missing = await request(app).get("/no-such-route");
    expect(missing.status).toBe(404);
    expectSecurityHeaders(missing.headers);

    const unauthenticated = await request(app).get("/v1/me");
    expect(unauthenticated.status).toBe(401);
    expectSecurityHeaders(unauthenticated.headers);
  });

  it("are set on an authenticated answer about a business's books", async () => {
    const { app } = createTestApi();
    const response = await request(app).get("/v1/paystack/connection").set("Authorization", await bearerFor("owner"));
    expect(response.status).toBe(200);
    expectSecurityHeaders(response.headers);
  });

  it("are set on the webhook receiver's replies too, which are mounted before the JSON parser", async () => {
    const { app } = createTestApi();
    const response = await request(app)
      .post("/webhooks/paystack/biz_1")
      .set("Content-Type", "application/json")
      .send("{}");
    expect(response.status).toBeGreaterThanOrEqual(400);
    expectSecurityHeaders(response.headers);
  });

  it("are set on an error the body parser raises", async () => {
    const app = createApp({ databaseCheck: async () => {} });
    const response = await request(app).post("/health").set("Content-Type", "application/json").send("{not json");
    expect(response.status).toBe(400);
    expectSecurityHeaders(response.headers);
  });

  it("add Strict-Transport-Security only when the API is served over https", async () => {
    const plain = await request(createApp({ databaseCheck: async () => {} })).get("/health");
    expect(plain.headers["strict-transport-security"]).toBeUndefined();

    const secure = await request(createApp({ databaseCheck: async () => {}, https: true })).get("/health");
    expect(secure.headers["strict-transport-security"]).toBe(HSTS_HEADER);
  });

  it("never advertise the framework", async () => {
    const response = await request(createApp({ databaseCheck: async () => {} })).get("/health");
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });

  it("forbid a browser from rendering anything an API response contains", () => {
    const csp = SECURITY_HEADERS["Content-Security-Policy"]!;
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(Object.isFrozen(SECURITY_HEADERS)).toBe(true);
  });
});
