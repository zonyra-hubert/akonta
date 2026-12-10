import { PaystackError } from "@akonta/paystack";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bearerFor } from "../testing/auth.js";
import { createTestApi } from "../testing/app.js";
import { TEST_SECRET_KEY } from "../testing/paystack.js";

const PATH = "/v1/payments/initialize";

afterEach(() => {
  vi.restoreAllMocks();
});

/** A test API where biz_1 (user "owner") has connected Paystack. */
async function connectedApi() {
  const api = createTestApi();
  await api.connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });
  return api;
}

describe("POST /v1/payments/initialize", () => {
  it("returns 201 with the checkout URL and stores a pending payment", async () => {
    const { app, payments } = await connectedApi();
    const response = await request(app)
      .post(PATH)
      .set("Authorization", await bearerFor("owner"))
      .send({ amountPesewas: 5_000, email: "kofi@example.com" });

    expect(response.status).toBe(201);
    expect(response.body.payment).toMatchObject({
      status: "pending",
      amountPesewas: 5_000,
      currency: "GHS",
      reference: expect.stringMatching(/^akt-/),
      checkoutUrl: expect.stringMatching(/^https:\/\/checkout\.paystack\.com\//),
    });
    expect(payments.rows).toHaveLength(1);
    expect(payments.rows[0]).toMatchObject({ businessId: "biz_1", reference: response.body.payment.reference });
  });

  it("returns 400 with field errors for an amount in cedis instead of pesewas", async () => {
    const { app, payments } = await connectedApi();
    const response = await request(app)
      .post(PATH)
      .set("Authorization", await bearerFor("owner"))
      .send({ amountPesewas: 50.25, email: "kofi@example.com" });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_FAILED");
    expect(response.body.error.details.fieldErrors.amountPesewas).toEqual([
      "Amount must be a whole number of pesewas.",
    ]);
    expect(payments.rows).toHaveLength(0);
  });

  it("returns 400 for a missing body", async () => {
    const { app } = await connectedApi();
    const response = await request(app).post(PATH).set("Authorization", await bearerFor("owner"));
    expect(response.status).toBe(400);
  });

  it("returns 409 PAYSTACK_NOT_CONNECTED for a business without keys", async () => {
    const { app } = await connectedApi();
    const response = await request(app)
      .post(PATH)
      .set("Authorization", await bearerFor("rival"))
      .send({ amountPesewas: 5_000, email: "kofi@example.com" });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("PAYSTACK_NOT_CONNECTED");
  });

  it("returns 503 when Paystack is down and stores nothing", async () => {
    const { app, paystack, payments } = await connectedApi();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    paystack.failWith = new PaystackError("UNAVAILABLE", "timeout");
    const response = await request(app)
      .post(PATH)
      .set("Authorization", await bearerFor("owner"))
      .send({ amountPesewas: 5_000, email: "kofi@example.com" });
    expect(response.status).toBe(503);
    expect(payments.rows).toHaveLength(0);
  });

  it("charges with the caller's own business key only", async () => {
    const { app, paystack } = await connectedApi();
    await request(app)
      .post(PATH)
      .set("Authorization", await bearerFor("owner"))
      .send({ amountPesewas: 5_000, email: "kofi@example.com" });
    expect(paystack.initialized[0]?.input.metadata).toEqual({ akonta_business_id: "biz_1" });
  });

  it("returns 403 before onboarding and 401 without a token", async () => {
    const { app } = await connectedApi();
    const body = { amountPesewas: 5_000, email: "kofi@example.com" };
    const newcomer = await request(app).post(PATH).set("Authorization", await bearerFor("newcomer")).send(body);
    const anonymous = await request(app).post(PATH).send(body);
    expect(newcomer.status).toBe(403);
    expect(anonymous.status).toBe(401);
  });
});
