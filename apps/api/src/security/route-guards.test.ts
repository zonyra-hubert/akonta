/**
 * Broken access control is OWASP's top risk, so every /v1 route is held to the same gate here,
 * in one table: no token, a forged or expired token, a deleted user and a user without a
 * business are all turned away before any handler runs. A new route belongs in ROUTES.
 */
import { deriveServiceTokenKey, signServiceToken } from "@akonta/service-auth";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createTestApi } from "../testing/app.js";
import { TEST_TOKEN_KEY, bearerFor } from "../testing/auth.js";

type Method = "get" | "post" | "put" | "delete";

/** Every route the authenticated API serves, and whether it needs a business. */
const ROUTES: readonly (readonly [Method, string, { business: boolean }])[] = [
  ["get", "/v1/me", { business: false }],
  ["get", "/v1/paystack/connection", { business: true }],
  ["put", "/v1/paystack/connection", { business: true }],
  ["delete", "/v1/paystack/connection", { business: true }],
  ["post", "/v1/payments/initialize", { business: true }],
  ["post", "/v1/customers", { business: true }],
  ["post", "/v1/invoices", { business: true }],
  ["post", "/v1/invoices/inv_1/payment-link", { business: true }],
  ["post", "/v1/chat", { business: true }],
  ["post", "/v1/chat/stream", { business: true }],
  ["post", "/v1/actions/act_1/approve", { business: true }],
  ["post", "/v1/actions/act_1/decline", { business: true }],
  ["get", "/v1/reconciliation", { business: true }],
  ["post", "/v1/reconciliation/runs", { business: true }],
];

const { app } = createTestApi();

function call(method: Method, path: string, authorization?: string) {
  const req = request(app)[method](path);
  if (authorization !== undefined) req.set("Authorization", authorization);
  return method === "get" || method === "delete" ? req : req.send({});
}

describe.each(ROUTES)("%s %s", (method, path, { business }) => {
  it("refuses a request without a token", async () => {
    const response = await call(method, path);
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("refuses a token signed with another key", async () => {
    const forged = await signServiceToken({ userId: "owner" }, deriveServiceTokenKey("not-the-api-secret-at-all"));
    expect((await call(method, path, `Bearer ${forged}`)).status).toBe(401);
  });

  it("refuses a token whose payload was changed after signing", async () => {
    const [header, , signature] = (await bearerFor("owner")).slice("Bearer ".length).split(".");
    const payload = Buffer.from(JSON.stringify({ sub: "rival", iss: "akonta-web", aud: "akonta-api" })).toString("base64url");
    expect((await call(method, path, `Bearer ${header}.${payload}.${signature}`)).status).toBe(401);
  });

  it("refuses an expired token", async () => {
    const expired = await signServiceToken({ userId: "owner" }, TEST_TOKEN_KEY, {
      now: new Date(Date.now() - 10 * 60_000),
    });
    const response = await call(method, path, `Bearer ${expired}`);
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("TOKEN_EXPIRED");
  });

  it("refuses a valid token for a user who no longer exists", async () => {
    expect((await call(method, path, await bearerFor("deleted-user"))).status).toBe(401);
  });

  it("refuses credentials that are not a bearer token", async () => {
    expect((await call(method, path, "Basic b3duZXI6cGFzc3dvcmQ=")).status).toBe(401);
  });

  it(business ? "refuses a user who has no business yet" : "serves a user who has no business yet", async () => {
    const response = await call(method, path, await bearerFor("newcomer"));
    if (business) {
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe("ONBOARDING_REQUIRED");
    } else {
      expect(response.status).toBe(200);
    }
  });
});

describe("unknown /v1 routes", () => {
  it("answer 401 before 404, so the API's shape is not mapped out anonymously", async () => {
    expect((await call("get", "/v1/ledger/export")).status).toBe(401);
    expect((await call("get", "/v1/ledger/export", await bearerFor("owner"))).status).toBe(404);
  });
});
