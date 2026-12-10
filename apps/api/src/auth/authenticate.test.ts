import { deriveServiceTokenKey, signServiceToken } from "@akonta/service-auth";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { errorHandler } from "../http/errors.js";
import { TEST_TOKEN_KEY, bearerFor, fakeUsers } from "../testing/auth.js";
import { businessAuth, requireBusiness, requireUser } from "./authenticate.js";

const users = fakeUsers({ owner: "biz_1", newcomer: null });

/** A tiny app with one route behind the middleware under test. */
function appWith(...middleware: express.RequestHandler[]) {
  const app = express();
  app.get("/probe", ...middleware, (_req, res) => {
    res.json({ auth: res.locals.auth });
  });
  app.get("/business", ...middleware, (_req, res) => {
    res.json(businessAuth(res));
  });
  app.use(errorHandler);
  return app;
}

const userOnly = appWith(requireUser({ key: TEST_TOKEN_KEY, users }));
const withBusiness = appWith(requireUser({ key: TEST_TOKEN_KEY, users }), requireBusiness);

describe("requireUser", () => {
  it("lets a valid token through and records the caller", async () => {
    const response = await request(userOnly).get("/probe").set("Authorization", await bearerFor("owner"));
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ auth: { userId: "owner", businessId: "biz_1" } });
  });

  it.each([
    ["no header", undefined],
    ["a non-bearer scheme", "Basic b3duZXI6cGFzcw=="],
    ["an empty bearer", "Bearer "],
    ["a garbage token", "Bearer not.a.token"],
  ])("returns 401 for %s", async (_label, header) => {
    const req = request(userOnly).get("/probe");
    if (header) req.set("Authorization", header);
    const response = await req;
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("returns 401 for a token signed with another secret", async () => {
    const forged = await signServiceToken({ userId: "owner" }, deriveServiceTokenKey("an-attackers-guess-at-secret"));
    const response = await request(userOnly).get("/probe").set("Authorization", `Bearer ${forged}`);
    expect(response.status).toBe(401);
  });

  it("says when the token has expired, so the web app can mint a new one", async () => {
    const stale = await signServiceToken({ userId: "owner" }, TEST_TOKEN_KEY, {
      now: new Date(Date.now() - 10 * 60_000),
    });
    const response = await request(userOnly).get("/probe").set("Authorization", `Bearer ${stale}`);
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("TOKEN_EXPIRED");
  });

  it("returns 401 when the user behind a valid token was deleted", async () => {
    const response = await request(userOnly).get("/probe").set("Authorization", await bearerFor("ghost"));
    expect(response.status).toBe(401);
    expect(response.body.error.message).toMatch(/no longer exists/);
  });
});

describe("requireBusiness", () => {
  it("lets owners of a business through", async () => {
    const response = await request(withBusiness).get("/business").set("Authorization", await bearerFor("owner"));
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ userId: "owner", businessId: "biz_1" });
  });

  it("returns 403 ONBOARDING_REQUIRED for users without a business", async () => {
    const response = await request(withBusiness).get("/business").set("Authorization", await bearerFor("newcomer"));
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("ONBOARDING_REQUIRED");
  });

  it("fails loudly when mounted without requireUser", async () => {
    const misconfigured = appWith(requireBusiness);
    const response = await request(misconfigured).get("/business");
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL_ERROR");
  });
});
