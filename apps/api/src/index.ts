import { ALL_TOOLS, PrismaAgentDataSource, createAnthropicModel, createToolbox, type ActionProposals } from "@akonta/agent";
import { disconnectPrisma, getPrisma, type PrismaClient } from "@akonta/db";
import { createPaystackClient } from "@akonta/paystack";
import Anthropic from "@anthropic-ai/sdk";
import { createActionProposals } from "./actions/action-proposals.js";
import { PrismaActionStore } from "./actions/action-store.js";
import { createAgentActions } from "./actions/agent-actions.js";
import { createApp } from "./app.js";
import { PrismaUserLookup } from "./auth/prisma-user-lookup.js";
import { createAnswerQuestion, type AnswerQuestion } from "./chat/answer-question.js";
import { loadConfig, type ChatConfig } from "./config.js";
import { createCreateCustomer } from "./customers/create-customer.js";
import { createSentryReporter, noopReporter } from "./observability/error-reporter.js";
import { createLogger } from "./observability/logger.js";
import { ONE_MINUTE_MS } from "./rate-limit/limits.js";
import { RedisRateLimitStore, createRateLimitRedis } from "./rate-limit/redis-store.js";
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
import { createReconciliationQueue } from "./reconciliation/queue.js";
import { PrismaReconciliationStore } from "./reconciliation/reconciliation-store.js";
import { createLogReminderSender } from "./reminders/reminder-sender.js";
import { createSendReminder } from "./reminders/send-reminder.js";
import { PrismaPaystackEventStore } from "./webhooks/event-store.js";
import { createReceivePaystackWebhook } from "./webhooks/receive-paystack-webhook.js";

const config = loadConfig();
const logger = createLogger({ service: "akonta-api", level: config.logLevel });
// First, so failures from here on are reported.
const errorReporter = config.sentry ? createSentryReporter(config.sentry) : noopReporter;
const db = getPrisma();
const paystack = createPaystackConnections({
  store: new PrismaConnectionStore(db),
  encryptionKey: config.paystackKeyEncryptionKey,
  createClient: (secretKey) => createPaystackClient({ secretKey, baseUrl: config.paystackBaseUrl }),
});
const startCheckout = createStartCheckout({ connections: paystack });
const invoices = new PrismaInvoiceStore(db);
const createInvoice = createCreateInvoice({ invoices });
const createPaymentLink = createCreatePaymentLink({
  invoices,
  startCheckout,
  callbackUrl: config.invoiceCallbackUrl,
});
const businessName = async (businessId: string) =>
  (await db.business.findUnique({ where: { id: businessId }, select: { name: true } }))?.name ?? null;
const actionStore = new PrismaActionStore(db);
// What the owner approved in chat is carried out here, never by the agent itself.
const agentActions = createAgentActions({
  store: actionStore,
  createInvoice,
  sendReminder: createSendReminder({
    invoices,
    createPaymentLink,
    // Swap for an email provider's sender to deliver reminders; this one only logs them.
    sender: createLogReminderSender((line) => logger.info(line)),
    businessName,
    onLinkUnavailable: (error) => logger.warn({ err: error }, "Sending a reminder without a payment link"),
  }),
  onUnexpectedFailure: (error, action) => {
    logger.error({ err: error, actionId: action.id, kind: action.kind }, "Agent action failed");
    errorReporter.capture(error, { tags: { action: action.kind } });
  },
});
// Stored webhook events go here; the worker process (src/worker.ts) posts them to the ledger.
const eventQueue = createPaystackEventQueue({
  connection: redisConnection(config.redisUrl),
  onError: (error) => logger.error({ err: error }, "Paystack event queue error"),
});
// Owners can ask for a reconciliation now; the worker runs it (and the daily one) off this queue.
const reconciliationQueue = createReconciliationQueue({
  connection: redisConnection(config.redisUrl),
  onError: (error) => logger.error({ err: error }, "Reconciliation queue error"),
});

// Rate limits are counted in Redis, so they hold across every API instance.
const rateLimitRedis = createRateLimitRedis(config.redisUrl, (error) =>
  logger.debug({ err: error }, "Rate limit Redis connection error"),
);
const rateLimitStore = new RedisRateLimitStore({ redis: rateLimitRedis });

/** The finance agent behind /v1/chat, or null (chat answers 503) without an Anthropic key. */
function createChat(chat: ChatConfig | null, prisma: PrismaClient, proposals: ActionProposals): AnswerQuestion | null {
  if (!chat) return null;
  // One SDK retry for a blip; the agent's own deadlines bound the total wait.
  // The origin is always passed, so the SDK never falls back to an unvalidated ANTHROPIC_BASE_URL.
  const anthropic = new Anthropic({ apiKey: chat.anthropicApiKey, baseURL: chat.anthropicBaseUrl, maxRetries: 1 });
  return createAnswerQuestion({
    model: createAnthropicModel({ messages: anthropic.messages, model: chat.model }),
    data: new PrismaAgentDataSource(prisma),
    // The agent may propose invoices and reminders; only /v1/actions carries them out.
    proposals,
    toolbox: createToolbox(ALL_TOOLS, {
      onError: (error, tool) => {
        logger.error({ err: error, tool }, "Agent tool failed");
        errorReporter.capture(error, { tags: { tool } });
      },
    }),
    businessName,
    limits: { maxSteps: chat.maxSteps, timeoutMs: chat.timeoutMs },
    // Counts only: the figures may be close to an owner's real ones, which do not belong in logs.
    onWithheld: ({ businessId, unsupportedFigures, corrections }) =>
      logger.warn(
        { businessId, unsupportedFigures: unsupportedFigures.length, corrections },
        "Withheld an ungrounded chat answer",
      ),
  });
}

const app = createApp({
  logger,
  errorReporter,
  https: config.publicUrl.startsWith("https://"),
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
    createInvoice,
    createPaymentLink,
    agentActions,
    reconciliation: { store: new PrismaReconciliationStore(db), queue: reconciliationQueue },
    answerQuestion: createChat(config.chat, db, createActionProposals({ store: actionStore })),
    chatRateLimit: {
      store: rateLimitStore,
      rule: { limit: config.rateLimits.chatPerMinute, windowMs: ONE_MINUTE_MS },
    },
  },
  webhooks: {
    receivePaystackWebhook: createReceivePaystackWebhook({
      connections: paystack,
      events: new PrismaPaystackEventStore(db),
      queue: eventQueue,
    }),
    rateLimit: {
      store: rateLimitStore,
      rule: { limit: config.rateLimits.webhookPerMinute, windowMs: ONE_MINUTE_MS },
    },
  },
});

const server = app.listen(config.port, () => {
  logger.info(
    {
      port: config.port,
      webhookUrl: `${config.publicUrl}/webhooks/paystack/<businessId>`,
      chatModel: config.chat?.model ?? null,
      errorReporting: config.sentry ? config.sentry.environment : "off",
    },
    config.chat ? "akonta-api listening" : "akonta-api listening (chat off: set ANTHROPIC_API_KEY to turn it on)",
  );
});

function shutdown(signal: NodeJS.Signals): void {
  logger.info({ signal }, "Shutting down");
  server.close(() => {
    void Promise.allSettled([
      eventQueue.close(),
      reconciliationQueue.close(),
      rateLimitRedis.quit(),
      disconnectPrisma(),
      errorReporter.flush(),
    ]).finally(() => process.exit(0));
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
