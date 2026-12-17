import { InvoiceStatus } from "@akonta/db";
import { PaystackError } from "@akonta/paystack";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestApi } from "../testing/app.js";
import { bearerFor } from "../testing/auth.js";
import { TEST_SECRET_KEY } from "../testing/paystack.js";

const PATH = "/v1/invoices";

afterEach(() => {
  vi.restoreAllMocks();
});

/** A test API where each business has a customer, and only biz_1 has connected Paystack. */
async function apiWithCustomers() {
  const api = createTestApi();
  await api.connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });
  const esi = await api.customers.create({ businessId: "biz_1", name: "Esi", email: "esi@example.com", phone: null });
  const yaw = await api.customers.create({ businessId: "biz_2", name: "Yaw", email: "yaw@example.com", phone: null });

  async function post(user: string, path: string, body?: object) {
    return request(api.app)
      .post(path)
      .set("Authorization", await bearerFor(user))
      .send(body);
  }
  async function issue(user = "owner", customerId = esi.id): Promise<string> {
    const response = await post(user, PATH, { customerId, amountPesewas: 45_000 });
    return response.body.invoice.id;
  }
  return { ...api, esi, yaw, post, issue };
}

describe("POST /v1/invoices", () => {
  it("returns 201 with the open invoice", async () => {
    const { post, esi } = await apiWithCustomers();
    const response = await post("owner", PATH, {
      customerId: esi.id,
      amountPesewas: 45_000,
      description: "Catering",
      dueDate: "2026-12-31",
    });

    expect(response.status).toBe(201);
    expect(response.body.invoice).toEqual({
      id: "inv_1",
      number: "INV-0001",
      status: "open",
      customerId: esi.id,
      description: "Catering",
      amountPesewas: 45_000,
      amountPaidPesewas: 0,
      currency: "GHS",
      dueDate: "2026-12-31",
      issuedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    });
  });

  it("works without a Paystack connection", async () => {
    const { post, yaw } = await apiWithCustomers();
    expect((await post("rival", PATH, { customerId: yaw.id, amountPesewas: 100 })).status).toBe(201);
  });

  it("returns 422 for another business's customer, and stores nothing", async () => {
    const { post, yaw, invoices } = await apiWithCustomers();
    const response = await post("owner", PATH, { customerId: yaw.id, amountPesewas: 100 });
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("CUSTOMER_NOT_FOUND");
    expect(invoices.rows).toHaveLength(0);
  });

  it("returns 400 with a message per field", async () => {
    const { post } = await apiWithCustomers();
    const response = await post("owner", PATH, { amountPesewas: 45.5, dueDate: "31/12/2026" });
    expect(response.status).toBe(400);
    expect(response.body.error.details.fieldErrors).toEqual({
      customerId: ["Choose a customer."],
      amountPesewas: ["Amount must be a whole number of pesewas."],
      dueDate: ["Enter a date like 2026-12-31."],
    });
  });
});

describe("POST /v1/invoices/:invoiceId/payment-link", () => {
  const linkPath = (invoiceId: string) => `${PATH}/${invoiceId}/payment-link`;

  it("returns the checkout, and the same one when repeated", async () => {
    const { post, issue, paystack } = await apiWithCustomers();
    const path = linkPath(await issue());

    const first = await post("owner", path);
    expect(first.status).toBe(200);
    expect(first.body.paymentLink).toEqual({
      paymentId: "pay_1",
      reference: expect.stringMatching(/^akt-/),
      amountPesewas: 45_000,
      payerEmail: "esi@example.com",
      checkoutUrl: expect.stringMatching(/^https:\/\/checkout\.paystack\.com\//),
    });
    expect((await post("owner", path, {})).body).toEqual(first.body);

    expect(paystack.initialized).toHaveLength(1);
    expect(paystack.initialized[0]?.input).toMatchObject({
      callbackUrl: "http://localhost:3000/payment-complete",
      metadata: { akonta_business_id: "biz_1", akonta_invoice_number: "INV-0001" },
    });
  });

  it("returns 404 for another business's invoice", async () => {
    const { post, issue } = await apiWithCustomers();
    const response = await post("rival", linkPath(await issue()));
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("INVOICE_NOT_FOUND");
  });

  it("returns 409 for a paid invoice", async () => {
    const { post, issue, invoices } = await apiWithCustomers();
    const id = await issue();
    invoices.rows[0] = { ...invoices.rows[0]!, status: InvoiceStatus.PAID };
    const response = await post("owner", linkPath(id));
    expect(response.status).toBe(409);
    expect(response.body.error).toMatchObject({
      code: "INVOICE_NOT_PAYABLE",
      message: "INV-0001 is not waiting for a payment.",
    });
  });

  it("returns 422 until someone has an email, then uses the one given", async () => {
    const { post, issue, customers } = await apiWithCustomers();
    const kofi = await customers.create({ businessId: "biz_1", name: "Kofi", email: null, phone: "0241234567" });
    const path = linkPath(await issue("owner", kofi.id));

    const missing = await post("owner", path);
    expect(missing.status).toBe(422);
    expect(missing.body.error.code).toBe("PAYER_EMAIL_REQUIRED");
    expect((await post("owner", path, { email: "nope" })).status).toBe(400);
    expect((await post("owner", path, { email: "kofi@example.com" })).body.paymentLink.payerEmail).toBe(
      "kofi@example.com",
    );
  });

  it("maps Paystack problems like the other payment routes", async () => {
    const { post, issue, paystack, yaw } = await apiWithCustomers();
    const notConnected = await post("rival", linkPath(await issue("rival", yaw.id)));
    expect(notConnected.status).toBe(409);
    expect(notConnected.body.error.code).toBe("PAYSTACK_NOT_CONNECTED");

    vi.spyOn(console, "warn").mockImplementation(() => {});
    paystack.failWith = new PaystackError("UNAVAILABLE", "timeout");
    expect((await post("owner", linkPath(await issue()))).status).toBe(503);
  });

  it("returns 403 before onboarding and 401 without a token", async () => {
    const { app, post, issue } = await apiWithCustomers();
    const path = linkPath(await issue());
    expect((await post("newcomer", path)).status).toBe(403);
    expect((await request(app).post(path)).status).toBe(401);
  });
});
