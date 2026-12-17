import { disconnectPrisma, getPrisma } from "@akonta/db";
import { createApp } from "./app.js";
import { PrismaUserLookup } from "./auth/prisma-user-lookup.js";
import { loadConfig } from "./config.js";
import { createCreateCustomer } from "./customers/create-customer.js";
import { PrismaCustomerStore } from "./customers/customer-store.js";
import { createCreateInvoice } from "./invoices/create-invoice.js";
import { PrismaInvoiceStore } from "./invoices/invoice-store.js";
import { createCreatePaymentLink } from "./invoices/payment-link.js";
import { createInitializePayment } from "./payments/initialize-payment.js";
import { PrismaPaymentStore } from "./payments/payment-store.js";
import { createStartCheckout } from "./payments/start-checkout.js";
import { createPaystackConnections } from "./paystack/connection-service.js";
import { PrismaConnectionStore } from "./paystack/connection-store.js";
import { createPaystackEventQueue, redisConnection } from "./posting/queue.js";
import { PrismaPaystackEventStore } from "./webhooks/event-store.js";
import { createReceivePaystackWebhook } from "./webhooks/receive-paystack-webhook.js";

const config = loadConfig();
const db = getPrisma();
const paystack = createPaystackConnections({
  store: new PrismaConnectionStore(db),
  encryptionKey: config.paystackKeyEncryptionKey,
});
const startCheckout = createStartCheckout({ connections: paystack });
const invoices = new PrismaInvoiceStore(db);
// Stored webhook events go here; the worker process (src/worker.ts) posts them to the ledger.
const eventQueue = createPaystackEventQueue({ connection: redisConnection(config.redisUrl) });

const app = createApp({
  webOrigin: config.webOrigin,
  v1: {
    serviceTokenKey: config.serviceTokenKey,
    users: new PrismaUserLookup(db),
    publicUrl: config.publicUrl,
    paystack,
    initializePayment: createInitializePayment({
      startCheckout,
      payments: new PrismaPaymentStore(db),
      callbackUrl: config.paystackCallbackUrl,
    }),
    createCustomer: createCreateCustomer({ customers: new PrismaCustomerStore(db) }),
    createInvoice: createCreateInvoice({ invoices }),
    createPaymentLink: createCreatePaymentLink({
      invoices,
      startCheckout,
      callbackUrl: config.invoiceCallbackUrl,
    }),
  },
  webhooks: {
    receivePaystackWebhook: createReceivePaystackWebhook({
      connections: paystack,
      events: new PrismaPaystackEventStore(db),
      queue: eventQueue,
    }),
  },
});

const server = app.listen(config.port, () => {
  console.log(`akonta-api listening on http://localhost:${config.port}`);
  console.log(`Paystack webhooks: ${config.publicUrl}/webhooks/paystack/<businessId>`);
});

function shutdown(signal: NodeJS.Signals): void {
  console.log(`${signal} received, shutting down`);
  server.close(() => {
    void Promise.allSettled([eventQueue.close(), disconnectPrisma()]).finally(() => process.exit(0));
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
