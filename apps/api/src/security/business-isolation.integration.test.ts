/**
 * Business isolation end to end: the real routes over the real Prisma stores and PostgreSQL,
 * with two businesses side by side. Kofi (biz_b) holds a perfectly valid session and knows, or
 * guesses, the ids of Ama's (biz_a) customers, invoices and agent proposals; every attempt to
 * read or act on them must fail as if they did not exist, and leave her books untouched.
 *
 * The in-memory route tests check the same rules against fakes; this suite is what proves the
 * SQL itself is scoped by business. Skipped unless TEST_DATABASE_URL is set.
 */
import { randomBytes } from "node:crypto";
import { AgentActionStatus, createPrismaClient, type PrismaClient } from "@akonta/db";
import type { Express } from "express";
import type pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createActionProposals } from "../actions/action-proposals.js";
import { PrismaActionStore } from "../actions/action-store.js";
import { createAgentActions } from "../actions/agent-actions.js";
import { createApp } from "../app.js";
import { createCreateCustomer } from "../customers/create-customer.js";
import { PrismaCustomerStore } from "../customers/customer-store.js";
import { createCreateInvoice } from "../invoices/create-invoice.js";
import { PrismaInvoiceStore } from "../invoices/invoice-store.js";
import { createCreatePaymentLink } from "../invoices/payment-link.js";
import { createInitializePayment } from "../payments/initialize-payment.js";
import { PrismaPaymentStore } from "../payments/payment-store.js";
import { createStartCheckout } from "../payments/start-checkout.js";
import { createPaystackConnections } from "../paystack/connection-service.js";
import { PrismaConnectionStore } from "../paystack/connection-store.js";
import { InMemoryPaystackEventQueue } from "../posting/queue.js";
import { InMemoryReconciliationQueue } from "../reconciliation/queue.js";
import { PrismaReconciliationStore } from "../reconciliation/reconciliation-store.js";
import { createSendReminder } from "../reminders/send-reminder.js";
import { TEST_TOKEN_KEY, bearerFor, fakeUsers } from "../testing/auth.js";
import { claimTestDatabase } from "../testing/database.js";
import { FakePaystack, TEST_SECRET_KEY } from "../testing/paystack.js";
import { chargeSuccessEvent, signedDelivery } from "../testing/webhooks.js";
import { PrismaPaystackEventStore } from "../webhooks/event-store.js";
import { createReceivePaystackWebhook } from "../webhooks/receive-paystack-webhook.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const AMA = "biz_a";
const KOFI = "biz_b";
/** Kofi's own Paystack test key, different from Ama's (TEST_SECRET_KEY). */
const KOFI_SECRET_KEY = "sk_test_fedcba9876543210fedcba9876543210fedcba98";
const PERIOD = { start: new Date("2026-12-01T06:00:00.000Z"), end: new Date("2026-12-15T06:00:00.000Z") };

/** The API as src/index.ts wires it, over PostgreSQL; only Paystack and the queues are fakes. */
function createDatabaseApi(db: PrismaClient): { app: Express; queue: InMemoryPaystackEventQueue } {
  const paystack = new FakePaystack();
  paystack.validKeys.add(TEST_SECRET_KEY).add(KOFI_SECRET_KEY);
  const connections = createPaystackConnections({
    store: new PrismaConnectionStore(db),
    encryptionKey: randomBytes(32),
    createClient: paystack.createClient,
  });
  const startCheckout = createStartCheckout({ connections });
  const invoices = new PrismaInvoiceStore(db);
  const createInvoice = createCreateInvoice({ invoices });
  const createPaymentLink = createCreatePaymentLink({ invoices, startCheckout, callbackUrl: "http://localhost:3000/paid" });
  const actionStore = new PrismaActionStore(db);
  const queue = new InMemoryPaystackEventQueue();

  const app = createApp({
    databaseCheck: async () => {},
    v1: {
      serviceTokenKey: TEST_TOKEN_KEY,
      users: fakeUsers({ ama: AMA, kofi: KOFI }),
      publicUrl: "https://api.akonta.test",
      paystack: connections,
      initializePayment: createInitializePayment({
        startCheckout,
        payments: new PrismaPaymentStore(db),
        callbackUrl: "http://localhost:3000/dashboard",
      }),
      createCustomer: createCreateCustomer({ customers: new PrismaCustomerStore(db) }),
      createInvoice,
      createPaymentLink,
      agentActions: createAgentActions({
        store: actionStore,
        createInvoice,
        sendReminder: createSendReminder({
          invoices,
          createPaymentLink,
          sender: { send: async () => {} },
          businessName: async () => "Test business",
        }),
      }),
      reconciliation: { store: new PrismaReconciliationStore(db), queue: new InMemoryReconciliationQueue() },
    },
    webhooks: {
      receivePaystackWebhook: createReceivePaystackWebhook({ connections, events: new PrismaPaystackEventStore(db), queue }),
    },
  });

  return { app, queue };
}

describe.skipIf(!databaseUrl)("business isolation (PostgreSQL)", () => {
  let lock: pg.Client | undefined;
  let db: PrismaClient;
  let app: Express;
  let queue: InMemoryPaystackEventQueue;
  let kofi: string;
  /** Ama's records, whose ids Kofi tries to use. */
  let amaCustomerId: string;
  let amaInvoiceId: string;
  let amaActionId: string;

  beforeAll(async () => {
    lock = await claimTestDatabase(databaseUrl!);
    db = createPrismaClient(databaseUrl);
    ({ app, queue } = createDatabaseApi(db));
    kofi = await bearerFor("kofi");
    await db.business.createMany({ data: [{ id: AMA, name: "Ama's Kitchen" }, { id: KOFI, name: "Kofi's Fabrics" }] });

    const ama = await bearerFor("ama");
    await request(app).put("/v1/paystack/connection").set("Authorization", ama).send({ secretKey: TEST_SECRET_KEY }).expect(200);
    const customer = await request(app)
      .post("/v1/customers")
      .set("Authorization", ama)
      .send({ name: "Esi Owusu", email: "esi@example.com" })
      .expect(201);
    amaCustomerId = customer.body.customer.id;
    const invoice = await request(app)
      .post("/v1/invoices")
      .set("Authorization", ama)
      .send({ customerId: amaCustomerId, amountPesewas: 45_000 })
      .expect(201);
    amaInvoiceId = invoice.body.invoice.id;
    const proposals = createActionProposals({ store: new PrismaActionStore(db) });
    ({ id: amaActionId } = await proposals.propose(
      AMA,
      { kind: "send_reminder", params: { invoiceId: amaInvoiceId }, summary: "Remind Esi Owusu about INV-0001" },
      new Date(),
    ));
    const store = new PrismaReconciliationStore(db);
    await store.startRun(AMA, PERIOD, PERIOD.end);
  });

  afterAll(async () => {
    await db?.$disconnect();
    await lock?.end();
  });

  it("does not show one business another's Paystack connection", async () => {
    const response = await request(app).get("/v1/paystack/connection").set("Authorization", kofi);
    expect(response.status).toBe(200);
    expect(response.body.connection).toBeNull();
  });

  it("refuses to invoice another business's customer", async () => {
    const response = await request(app)
      .post("/v1/invoices")
      .set("Authorization", kofi)
      .send({ customerId: amaCustomerId, amountPesewas: 100 });
    // 422, the same answer as for a customer id that exists nowhere: nothing confirms it is real.
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("CUSTOMER_NOT_FOUND");
    expect(await db.invoice.count({ where: { businessId: KOFI } })).toBe(0);
  });

  it("refuses to open a payment link for another business's invoice", async () => {
    const response = await request(app).post(`/v1/invoices/${amaInvoiceId}/payment-link`).set("Authorization", kofi).send({});
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("INVOICE_NOT_FOUND");
    expect(await db.payment.count()).toBe(0);
  });

  it("refuses to approve or decline another business's agent proposal, which stays pending", async () => {
    for (const decision of ["approve", "decline"]) {
      const response = await request(app).post(`/v1/actions/${amaActionId}/${decision}`).set("Authorization", kofi).send({});
      expect(response.status, decision).toBe(404);
    }
    expect((await db.agentAction.findUniqueOrThrow({ where: { id: amaActionId } })).status).toBe(AgentActionStatus.PENDING);
  });

  it("does not show one business another's reconciliation runs", async () => {
    const response = await request(app).get("/v1/reconciliation").set("Authorization", kofi);
    expect(response.body).toEqual({ run: null });
  });

  it("files a customer under the caller's business whatever the body claims", async () => {
    const response = await request(app)
      .post("/v1/customers")
      .set("Authorization", kofi)
      .send({ name: "Yaw Mensah", businessId: AMA });
    expect(response.status).toBe(201);
    const stored = await db.customer.findUniqueOrThrow({ where: { id: response.body.customer.id } });
    expect(stored.businessId).toBe(KOFI);
  });

  it("does not let one business's disconnect remove another's Paystack connection", async () => {
    await request(app).delete("/v1/paystack/connection").set("Authorization", kofi);
    expect(await db.paystackConnection.count({ where: { businessId: AMA } })).toBe(1);
  });

  it("refuses a webhook for one business signed with another business's Paystack key", async () => {
    await request(app).put("/v1/paystack/connection").set("Authorization", kofi).send({ secretKey: KOFI_SECRET_KEY }).expect(200);
    const { rawBody, signature } = signedDelivery(chargeSuccessEvent({ metadata: { akonta_business_id: AMA } }), KOFI_SECRET_KEY);
    const response = await request(app)
      .post(`/webhooks/paystack/${AMA}`)
      .set("Content-Type", "application/json")
      .set("x-paystack-signature", signature)
      .send(rawBody.toString("utf8"));
    expect(response.status).toBe(401);
    expect(await db.paystackEvent.count()).toBe(0);
    expect(queue.eventIds).toEqual([]);
  });

  it("leaves the other business's books exactly as they were", async () => {
    expect(await db.invoice.findMany({ where: { businessId: AMA }, select: { id: true, status: true } })).toEqual([
      { id: amaInvoiceId, status: "OPEN" },
    ]);
    expect(await db.customer.count({ where: { businessId: AMA } })).toBe(1);
  });
});
