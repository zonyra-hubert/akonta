import request from "supertest";
import { describe, expect, it } from "vitest";
import { createTestApi } from "../testing/app.js";
import { bearerFor } from "../testing/auth.js";

const NOW = new Date();

/** The test API with one customer and invoice for biz_1, and a proposal of each kind. */
async function setup() {
  const api = createTestApi();
  const kofi = await api.customers.create({ businessId: "biz_1", name: "Kofi Boateng", email: "kofi@example.com", phone: null });
  const invoice = (await api.invoices.create({
    businessId: "biz_1",
    customerId: kofi.id,
    amountPesewas: 30_000,
    currency: "GHS",
    description: null,
    dueDate: null,
    issuedAt: NOW,
  }))!;
  const newInvoice = await api.proposals.propose(
    "biz_1",
    {
      kind: "create_invoice",
      params: { customerId: kofi.id, amountPesewas: 25_000, description: "Kente", dueDate: null },
      summary: "Invoice Kofi Boateng GHS 250.00 for Kente",
    },
    NOW,
  );
  const reminder = await api.proposals.propose(
    "biz_1",
    { kind: "send_reminder", params: { invoiceId: invoice.id }, summary: "Remind Kofi about INV-0001" },
    NOW,
  );
  return { ...api, newInvoice, reminder };
}

const approve = async (app: Parameters<typeof request>[0], id: string, user = "owner") =>
  request(app)
    .post(`/v1/actions/${id}/approve`)
    .set("Authorization", await bearerFor(user));

describe("POST /v1/actions/:actionId/approve", () => {
  it("issues the proposed invoice and returns the executed action", async () => {
    const { app, newInvoice, invoices } = await setup();
    const response = await approve(app, newInvoice.id);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      action: {
        id: newInvoice.id,
        kind: "create_invoice",
        summary: "Invoice Kofi Boateng GHS 250.00 for Kente",
        state: "executed",
        expiresAt: newInvoice.expiresAt.toISOString(),
        result: { invoiceId: "inv_2", invoiceNumber: "INV-0002", amountPesewas: 25_000 },
        failureReason: null,
      },
    });
    expect(invoices.rows.map((row) => row.amountPesewas)).toEqual([30_000, 25_000]);
  });

  it("sends the proposed reminder, without a link while Paystack is not connected", async () => {
    const { app, reminder, remindersSent } = await setup();
    const response = await approve(app, reminder.id);

    expect(response.body.action).toMatchObject({
      state: "executed",
      result: { invoiceNumber: "INV-0001", sentTo: "kofi@example.com", amountDuePesewas: 30_000, paymentUrl: null },
    });
    expect(remindersSent).toEqual([expect.objectContaining({ to: "kofi@example.com", invoiceNumber: "INV-0001" })]);
  });

  it("answers 409 with the outcome to a second approval, and does nothing again", async () => {
    const { app, newInvoice, invoices } = await setup();
    await approve(app, newInvoice.id);
    const again = await approve(app, newInvoice.id);

    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: "ACTION_ALREADY_DECIDED", details: { action: { state: "executed" } } });
    expect(invoices.rows).toHaveLength(2);
  });

  it("answers 410 once the approval window has closed", async () => {
    const { app, actionStore, newInvoice, invoices } = await setup();
    actionStore.rows[0] = { ...actionStore.rows[0]!, expiresAt: new Date(Date.now() - 1_000) };
    const response = await approve(app, newInvoice.id);

    expect(response.status).toBe(410);
    expect(response.body.error).toMatchObject({ code: "ACTION_EXPIRED", details: { action: { state: "expired" } } });
    expect(invoices.rows).toHaveLength(1);
  });

  it("answers 200 with a failed action when the change can no longer be made", async () => {
    const { app, reminder, invoices, remindersSent } = await setup();
    invoices.rows[0] = { ...invoices.rows[0]!, amountPaidPesewas: 30_000 };
    const response = await approve(app, reminder.id);

    expect(response.status).toBe(200);
    expect(response.body.action).toMatchObject({ state: "failed", failureReason: expect.stringMatching(/no reminder was sent/) });
    expect(remindersSent).toEqual([]);
  });

  it("answers 404 for another business's action, and for ids that cannot exist", async () => {
    const { app, newInvoice, invoices } = await setup();
    expect((await approve(app, newInvoice.id, "rival")).status).toBe(404);
    const odd = await approve(app, "act_1%27%20OR%201%3D1");
    expect(odd.status).toBe(404);
    expect(odd.body.error.code).toBe("ACTION_NOT_FOUND");
    expect(invoices.rows).toHaveLength(1);
  });

  it("answers 403 before onboarding and 401 without a token", async () => {
    const { app, newInvoice } = await setup();
    expect((await approve(app, newInvoice.id, "newcomer")).status).toBe(403);
    expect((await request(app).post(`/v1/actions/${newInvoice.id}/approve`)).status).toBe(401);
  });
});

describe("POST /v1/actions/:actionId/decline", () => {
  it("declines without carrying anything out", async () => {
    const { app, newInvoice, invoices } = await setup();
    const response = await request(app)
      .post(`/v1/actions/${newInvoice.id}/decline`)
      .set("Authorization", await bearerFor("owner"));

    expect(response.status).toBe(200);
    expect(response.body.action).toMatchObject({ id: newInvoice.id, state: "declined", result: null });
    expect(invoices.rows).toHaveLength(1);
    expect((await approve(app, newInvoice.id)).status).toBe(409);
  });

  it("answers 404 for an action that does not exist", async () => {
    const { app } = await setup();
    const response = await request(app)
      .post("/v1/actions/act_404/decline")
      .set("Authorization", await bearerFor("owner"));
    expect(response.status).toBe(404);
  });
});
