import { randomBytes } from "node:crypto";
import type { Express } from "express";
import { createApp } from "../app.js";
import { createInitializePayment } from "../payments/initialize-payment.js";
import { InMemoryPaymentStore } from "../payments/payment-store.js";
import { createStartCheckout } from "../payments/start-checkout.js";
import { createPaystackConnections } from "../paystack/connection-service.js";
import { InMemoryPaystackEventQueue } from "../posting/queue.js";
import { InMemoryConnectionStore } from "../paystack/connection-store.js";
import { InMemoryPaystackEventStore } from "../webhooks/event-store.js";
import { createReceivePaystackWebhook } from "../webhooks/receive-paystack-webhook.js";
import { TEST_TOKEN_KEY, fakeUsers } from "./auth.js";
import { FakePaystack, TEST_SECRET_KEY } from "./paystack.js";

/**
 * The full API wired to in-memory fakes. Users: "owner" owns biz_1, "rival" owns biz_2,
 * "newcomer" has no business yet.
 */
export function createTestApi() {
  const connectionStore = new InMemoryConnectionStore();
  const paystack = new FakePaystack();
  paystack.validKeys.add(TEST_SECRET_KEY);
  const connections = createPaystackConnections({
    store: connectionStore,
    encryptionKey: randomBytes(32),
    createClient: paystack.createClient,
  });

  const payments = new InMemoryPaymentStore();
  const startCheckout = createStartCheckout({ connections });
  const initializePayment = createInitializePayment({
    startCheckout,
    payments,
    callbackUrl: "http://localhost:3000/dashboard",
  });

  const events = new InMemoryPaystackEventStore();
  const queue = new InMemoryPaystackEventQueue();

  const app: Express = createApp({
    databaseCheck: async () => {},
    v1: {
      serviceTokenKey: TEST_TOKEN_KEY,
      users: fakeUsers({ owner: "biz_1", rival: "biz_2", newcomer: null }),
      paystack: connections,
      initializePayment,
      publicUrl: "https://api.akonta.test",
    },
    webhooks: { receivePaystackWebhook: createReceivePaystackWebhook({ connections, events, queue }) },
  });

  return { app, connectionStore, connections, events, paystack, payments, queue };
}
