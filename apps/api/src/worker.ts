/**
 * The worker: a separate process from the API that takes stored Paystack events off the queue
 * and books them in the ledger, and (with PAYSTACK_KEY_ENCRYPTION_KEY set) reconciles each
 * business's Paystack settlements against its ledger every day. Run it next to the API
 * (`pnpm dev:worker`); run more than one for throughput, since every step is idempotent and
 * Postgres arbitrates races.
 */
import { disconnectPrisma, getPrisma } from "@akonta/db";
import { PrismaLedgerRepository, createLedgerService } from "@akonta/ledger";
import { createPaystackClient } from "@akonta/paystack";
import { loadWorkerConfig, type ReconciliationConfig } from "./config.js";
import { createSentryReporter, noopReporter } from "./observability/error-reporter.js";
import { reportFinalJobFailures } from "./observability/job-failures.js";
import { createLogger } from "./observability/logger.js";
import { createPaystackConnections } from "./paystack/connection-service.js";
import { PrismaConnectionStore } from "./paystack/connection-store.js";
import { createProcessPaystackEvent } from "./posting/process-paystack-event.js";
import { PrismaPostingStore } from "./posting/posting-store.js";
import { PAYSTACK_EVENTS_QUEUE, createPaystackEventQueue, redisConnection } from "./posting/queue.js";
import { startPaystackEventWorker, sweepWaitingEvents } from "./posting/worker.js";
import {
  RECONCILIATION_QUEUE,
  createReconciliationJobHandler,
  createReconciliationQueue,
  startReconciliationWorker,
} from "./reconciliation/queue.js";
import { createReconcileBusiness } from "./reconciliation/reconcile-business.js";
import { PrismaReconciliationStore } from "./reconciliation/reconciliation-store.js";

/** How often the worker looks for events whose job went missing. */
const SWEEP_INTERVAL_MS = 60_000;

const config = loadWorkerConfig();
const logger = createLogger({ service: "akonta-worker", level: config.logLevel });
// First, so failures from here on are reported.
const reporter = config.sentry ? createSentryReporter(config.sentry) : noopReporter;
const db = getPrisma();
const store = new PrismaPostingStore(db);
const connection = redisConnection(config.redisUrl);
// Only used by the sweep, to put lost events back on the queue.
const queue = createPaystackEventQueue({
  connection,
  onError: (error) => logger.error({ err: error }, "Paystack event queue error"),
});

const worker = startPaystackEventWorker({
  connection,
  store,
  concurrency: config.concurrency,
  log: logger.child({ job: "post-paystack-event" }),
  process: createProcessPaystackEvent({ store, ledger: createLedgerService(new PrismaLedgerRepository(db)) }),
});
reportFinalJobFailures(worker, reporter, PAYSTACK_EVENTS_QUEUE);

/** The daily settlement reconciliation, or null when the encryption key is not configured. */
function startReconciliation(settings: ReconciliationConfig | null) {
  if (!settings) {
    logger.info("Reconciliation off: set PAYSTACK_KEY_ENCRYPTION_KEY for the worker to turn it on");
    return null;
  }
  const reconciliationStore = new PrismaReconciliationStore(db);
  const connections = createPaystackConnections({
    store: new PrismaConnectionStore(db),
    encryptionKey: settings.paystackKeyEncryptionKey,
    createClient: (secretKey) => createPaystackClient({ secretKey, baseUrl: settings.paystackBaseUrl }),
  });
  const log = logger.child({ job: "reconciliation" });
  const reconciliationQueue = createReconciliationQueue({
    connection,
    onError: (error) => log.error({ err: error }, "Reconciliation queue error"),
  });
  const reconciliationWorker = startReconciliationWorker({
    connection,
    log,
    handle: createReconciliationJobHandler({
      reconcile: createReconcileBusiness({
        store: reconciliationStore,
        clientFor: (businessId) => connections.clientFor(businessId),
        periodDays: settings.periodDays,
        onUnexpectedError: (error, businessId) => log.error({ err: error, businessId }, "Reconciliation failed"),
      }),
      store: reconciliationStore,
      queue: reconciliationQueue,
      log,
    }),
  });
  reportFinalJobFailures(reconciliationWorker, reporter, RECONCILIATION_QUEUE);
  reconciliationQueue
    .scheduleDaily(settings.cron)
    .then(() =>
      log.info({ cron: settings.cron, timeZone: "Africa/Accra", periodDays: settings.periodDays }, "Reconciliation scheduled"),
    )
    .catch((error: Error) => log.error({ err: error }, "Could not schedule reconciliation"));
  return { queue: reconciliationQueue, worker: reconciliationWorker };
}

const reconciliation = startReconciliation(config.reconciliation);

async function sweep(): Promise<void> {
  try {
    const count = await sweepWaitingEvents({ store, queue });
    if (count > 0) logger.info({ count }, "Re-queued waiting Paystack events");
  } catch (error) {
    logger.error({ err: error }, "Sweep for waiting Paystack events failed");
    reporter.capture(error, { tags: { job: "sweep" } });
  }
}

// Once at startup, to pick up whatever arrived while no worker was running, then periodically.
void sweep();
const sweepTimer = setInterval(() => void sweep(), SWEEP_INTERVAL_MS);

worker.on("ready", () => {
  logger.info(
    { concurrency: config.concurrency, errorReporting: config.sentry ? config.sentry.environment : "off" },
    "akonta-worker posting Paystack events",
  );
});

let stopping = false;

/** Lets running jobs finish before closing connections, so no job is cut off mid-post. */
function shutdown(signal: NodeJS.Signals): void {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, "Shutting down after running jobs finish");
  clearInterval(sweepTimer);
  void Promise.allSettled([worker.close(), reconciliation?.worker.close()])
    .then(() => Promise.allSettled([queue.close(), reconciliation?.queue.close(), disconnectPrisma(), reporter.flush()]))
    .finally(() => process.exit(0));
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
