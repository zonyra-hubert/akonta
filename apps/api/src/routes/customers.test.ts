import request from "supertest";
import { describe, expect, it } from "vitest";
import { createTestApi } from "../testing/app.js";
import { bearerFor } from "../testing/auth.js";

const PATH = "/v1/customers";

describe("POST /v1/customers", () => {
  it("returns 201 with the customer, stored for the caller's business", async () => {
    const { app, customers } = createTestApi();
    const response = await request(app)
      .post(PATH)
      .set("Authorization", await bearerFor("owner"))
      .send({ name: "Esi Owusu", email: "Esi@example.com", phone: "024 123 4567" });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      customer: { id: "cus_1", name: "Esi Owusu", email: "esi@example.com", phone: "024 123 4567" },
    });
    expect(customers.rows[0]?.businessId).toBe("biz_1");
  });

  it("ignores a businessId in the body", async () => {
    const { app, customers } = createTestApi();
    await request(app)
      .post(PATH)
      .set("Authorization", await bearerFor("owner"))
      .send({ name: "Esi", businessId: "biz_2" });
    expect(customers.rows[0]?.businessId).toBe("biz_1");
  });

  it("returns 400 with field errors, also for a missing body", async () => {
    const { app } = createTestApi();
    const authorization = await bearerFor("owner");
    const invalid = await request(app).post(PATH).set("Authorization", authorization).send({ name: " ", email: "x" });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.details.fieldErrors).toEqual({
      name: ["Enter the customer's name."],
      email: ["Enter a valid email address."],
    });

    const empty = await request(app).post(PATH).set("Authorization", authorization);
    expect(empty.status).toBe(400);
  });

  it("returns 409 for an email the business already has", async () => {
    const { app } = createTestApi();
    const authorization = await bearerFor("owner");
    const body = { name: "Esi", email: "esi@example.com" };
    await request(app).post(PATH).set("Authorization", authorization).send(body);
    const response = await request(app).post(PATH).set("Authorization", authorization).send(body);
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("CUSTOMER_EMAIL_TAKEN");
  });

  it("returns 403 before onboarding and 401 without a token", async () => {
    const { app } = createTestApi();
    const newcomer = await request(app)
      .post(PATH)
      .set("Authorization", await bearerFor("newcomer"))
      .send({ name: "Esi" });
    expect(newcomer.status).toBe(403);
    expect((await request(app).post(PATH).send({ name: "Esi" })).status).toBe(401);
  });
});
