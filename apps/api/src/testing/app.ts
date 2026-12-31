import { randomBytes } from "node:crypto";
import type { Express } from "express";
import { createApp } from "../app.js";
import { createActionProposals } from "../actions/action-proposals.js";
import { InMemoryActionStore } from "../actions/action-store.js";
import { createAgentActions } from "../actions/agent-actions.js";
import type { AnswerQuestion } from "../chat/answer-question.js";
import { createCreateCustomer } from "../customers/create-customer.js";
import { InMemoryCustomerStore } from "../customers/customer-store.js";
import { createCreateInvoice } from "../invoices/create-invoice.js";
import { InMemoryInvoiceStore } from "../invoices/invoice-store.js";
import { createCreatePaymentLink } from "../invoices/payment-link.js";
import { createInitializePayment } from "../payments/initialize-payment.js";
import { InMemoryPaymentStore } from "../payments/payment-store.js";
import { createStartCheckout } from "../payments/start-checkout.js";
import { createPaystackConnections } from "../paystack/connection-service.js";
import { InMemoryPaystackEventQueue } from "../posting/queue.js";
import { InMemoryConnectionStore } from "../paystack/connection-store.js";
import { InMemoryReconciliationQueue } from "../reconciliation/queue.js";
import { InMemoryReconciliationStore } from "../reconciliation/reconciliation-store.js";
import { InMemoryPaystackEventStore } from "../webhooks/event-store.js";
import { createReceivePaystackWebhook } from "../webhooks/receive-paystack-webhook.js";
import type { PaymentReminder } from "../reminders/reminder-sender.js";
import { createSendReminder } from "../reminders/send-reminder.js";
import type { ErrorReporter } from "../observability/error-reporter.js";
import type { Logger } from "../observability/logger.js";
import { InMemoryRateLimitStore, type RateLimitRule } from "../rate-limit/rate-limiter.js";
import { TEST_TOKEN_KEY, fakeUsers } from "./auth.js";
import { FakePaystack, TEST_SECRET_KEY } from "./paystack.js";

export interface TestApiOptions {
  /** The chat agent; chat answers 503 without one, as when ANTHROPIC_API_KEY is unset. */
  readonly answerQuestion?: AnswerQuestion;
  /** Where the API logs; silent unless given (see testing/logs.ts to read lines back). */
  readonly logger?: Logger;
  /** Caps chat questions per business, counted in memory. No limit unless given. */
  readonly chatRateLimit?: RateLimitRule;
  /** Caps webhook deliveries per business URL, counted in memory. No limit unless given. */
  readonly webhookRateLimit?: RateLimitRule;
  /** Receives unexpected errors, as Sentry would. Reports nothing unless given. */
  readonly errorReporter?: ErrorReporter;
}

/**
 * The full API wired to in-memory fakes. Users: "owner" owns biz_1, "rival" owns biz_2,
 * "newcomer" has no business yet.
 */
export function createTestApi({
  answerQuestion,
  logger,
  chatRateLimit,
  webhookRateLimit,
  errorReporter,
}: TestApiOptions = {}) {
  const rateLimitStore = new InMemoryRateLimitStore();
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

  const customers = new InMemoryCustomerStore();
  const invoices = new InMemoryInvoiceStore(customers);

  const createInvoice = createCreateInvoice({ invoices });
  const createPaymentLink = createCreatePaymentLink({
    invoices,
    startCheckout,
    callbackUrl: "http://localhost:3000/payment-complete",
  });
  const actionStore = new InMemoryActionStore();
  const proposals = createActionProposals({ store: actionStore });
  const remindersSent: PaymentReminder[] = [];
  const agentActions = createAgentActions({
    store: actionStore,
    createInvoice,
    sendReminder: createSendReminder({
      invoices,
      createPaymentLink,
      sender: { send: async (reminder) => void remindersSent.push(reminder) },
      businessName: async () => "Ama's Kitchen",
    }),
  });

  const events = new InMemoryPaystackEventStore();
  const queue = new InMemoryPaystackEventQueue();
  const reconciliationStore = new InMemoryReconciliationStore();
  const reconciliationQueue = new InMemoryReconciliationQueue();

  const app: Express = createApp({
    databaseCheck: async () => {},
    ...(logger && { logger }),
    ...(errorReporter && { errorReporter }),
    v1: {
      serviceTokenKey: TEST_TOKEN_KEY,
      users: fakeUsers({ owner: "biz_1", rival: "biz_2", newcomer: null }),
      paystack: connections,
      initializePayment,
      createCustomer: createCreateCustomer({ customers }),
      createInvoice,
      createPaymentLink,
      agentActions,
      reconciliation: { store: reconciliationStore, queue: reconciliationQueue },
      publicUrl: "https://api.akonta.test",
      ...(answerQuestion && { answerQuestion }),
      ...(chatRateLimit && { chatRateLimit: { store: rateLimitStore, rule: chatRateLimit } }),
    },
    webhooks: {
      receivePaystackWebhook: createReceivePaystackWebhook({ connections, events, queue }),
      ...(webhookRateLimit && { rateLimit: { store: rateLimitStore, rule: webhookRateLimit } }),
    },
  });

  return {
    app,
    actionStore,
    connectionStore,
    connections,
    customers,
    events,
    invoices,
    paystack,
    payments,
    proposals,
    queue,
    reconciliationQueue,
    reconciliationStore,
    remindersSent,
  };
}
