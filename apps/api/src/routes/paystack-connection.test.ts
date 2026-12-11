import { PaystackError } from "@akonta/paystack";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bearerFor } from "../testing/auth.js";
import { createTestApi } from "../testing/app.js";
import { LIVE_SECRET_KEY, TEST_PUBLIC_KEY, TEST_SECRET_KEY } from "../testing/paystack.js";

const PATH = "/v1/paystack/connection";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PUT /v1/paystack/connection", () => {
  it("connects test keys and never echoes the secret", async () => {
    const { app, connectionStore } = createTestApi();
    const response = await request(app)
      .put(PATH)
      .set("Authorization", await bearerFor("owner"))
      .send({ secretKey: TEST_SECRET_KEY, publicKey: TEST_PUBLIC_KEY });

    expect(response.status).toBe(200);
    expect(response.body.connection).toEqual({
      mode: "test",
      secretKeyLast4: "4567",
      publicKey: TEST_PUBLIC_KEY,
      connectedAt: expect.any(String),
      webhookUrl: "https://api.akonta.test/webhooks/paystack/biz_1",
    });
    expect(response.text).not.toContain(TEST_SECRET_KEY);
    expect(connectionStore.rows.has("biz_1")).toBe(true);
  });

  it("returns 400 when the body is not an object with a secretKey", async () => {
    const { app } = createTestApi();
    const response = await request(app).put(PATH).set("Authorization", await bearerFor("owner")).send({ key: 1 });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_FAILED");
  });

  it("returns 422 LIVE_MODE_NOT_ALLOWED for live keys", async () => {
    const { app } = createTestApi();
    const response = await request(app)
      .put(PATH)
      .set("Authorization", await bearerFor("owner"))
      .send({ secretKey: LIVE_SECRET_KEY });
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("LIVE_MODE_NOT_ALLOWED");
  });

  it("returns 422 KEY_REJECTED when Paystack refuses the key", async () => {
    const { app } = createTestApi();
    const response = await request(app)
      .put(PATH)
      .set("Authorization", await bearerFor("owner"))
      .send({ secretKey: "sk_test_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" });
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("KEY_REJECTED");
  });

  it("returns 503 when Paystack is unreachable", async () => {
    const { app, paystack } = createTestApi();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    paystack.failWith = new PaystackError("UNAVAILABLE", "timeout");
    const response = await request(app)
      .put(PATH)
      .set("Authorization", await bearerFor("owner"))
      .send({ secretKey: TEST_SECRET_KEY });
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("PAYSTACK_UNAVAILABLE");
  });

  it("returns 502 for other upstream failures without leaking Paystack's message", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { app, paystack } = createTestApi();
    paystack.failWith = new PaystackError("INVALID_RESPONSE", "internal upstream detail");
    const response = await request(app)
      .put(PATH)
      .set("Authorization", await bearerFor("owner"))
      .send({ secretKey: TEST_SECRET_KEY });
    expect(response.status).toBe(502);
    expect(response.text).not.toContain("internal upstream detail");
  });

  it("returns 403 for users who have not set up a business", async () => {
    const { app } = createTestApi();
    const response = await request(app)
      .put(PATH)
      .set("Authorization", await bearerFor("newcomer"))
      .send({ secretKey: TEST_SECRET_KEY });
    expect(response.status).toBe(403);
  });

  it("returns 401 without a token", async () => {
    const { app } = createTestApi();
    const response = await request(app).put(PATH).send({ secretKey: TEST_SECRET_KEY });
    expect(response.status).toBe(401);
  });
});

describe("GET /v1/paystack/connection", () => {
  it("returns null before connecting", async () => {
    const { app } = createTestApi();
    const response = await request(app).get(PATH).set("Authorization", await bearerFor("owner"));
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ connection: null });
  });

  it("only ever shows the caller's own business", async () => {
    const { app, connections } = createTestApi();
    await connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });

    const own = await request(app).get(PATH).set("Authorization", await bearerFor("owner"));
    const rival = await request(app).get(PATH).set("Authorization", await bearerFor("rival"));
    expect(own.body.connection).toMatchObject({
      secretKeyLast4: "4567",
      webhookUrl: "https://api.akonta.test/webhooks/paystack/biz_1",
    });
    expect(rival.body.connection).toBeNull();
  });
});

describe("DELETE /v1/paystack/connection", () => {
  it("disconnects, then reports 404 when there is nothing left", async () => {
    const { app, connections } = createTestApi();
    await connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });

    const first = await request(app).delete(PATH).set("Authorization", await bearerFor("owner"));
    expect(first.status).toBe(204);
    await expect(connections.status("biz_1")).resolves.toBeNull();

    const second = await request(app).delete(PATH).set("Authorization", await bearerFor("owner"));
    expect(second.status).toBe(404);
    expect(second.body.error.code).toBe("PAYSTACK_NOT_CONNECTED");
  });

  it("cannot disconnect another business", async () => {
    const { app, connections } = createTestApi();
    await connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });
    const response = await request(app).delete(PATH).set("Authorization", await bearerFor("rival"));
    expect(response.status).toBe(404);
    await expect(connections.status("biz_1")).resolves.not.toBeNull();
  });
});
