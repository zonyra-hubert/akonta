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
import { createPaystackConnections } from "./paystack/connection-service.js";
import { PrismaConnectionStore } from "./paystack/connection-store.js";
import { createProcessPaystackEvent } from "./posting/process-paystack-event.js";
import { PrismaPostingStore } from "./posting/posting-store.js";
import { createPaystackEventQueue, redisConnection } from "./posting/queue.js";
import { startPaystackEventWorker, sweepWaitingEvents } from "./posting/worker.js";
import {
  createReconciliationJobHandler,
  createReconciliationQueue,
  startReconciliationWorker,
} from "./reconciliation/queue.js";
import { createReconcileBusiness } from "./reconciliation/reconcile-business.js";
import { PrismaReconciliationStore } from "./reconciliation/reconciliation-store.js";

/** How often the worker looks for events whose job went missing. */
const SWEEP_INTERVAL_MS = 60_000;

const config = loadWorkerConfig();
const db = getPrisma();
const store = new PrismaPostingStore(db);
const connection = redisConnection(config.redisUrl);
// Only used by the sweep, to put lost events back on the queue.
const queue = createPaystackEventQueue({ connection });

const worker = startPaystackEventWorker({
  connection,
  store,
  concurrency: config.concurrency,
  process: createProcessPaystackEvent({ store, ledger: createLedgerService(new PrismaLedgerRepository(db)) }),
});

/** The daily settlement reconciliation, or null when the encryption key is not configured. */
function startReconciliation(settings: ReconciliationConfig | null) {
  if (!settings) {
    console.log("Reconciliation: off (set PAYSTACK_KEY_ENCRYPTION_KEY for the worker to turn it on)");
    return null;
  }
  const reconciliationStore = new PrismaReconciliationStore(db);
  const connections = createPaystackConnections({
    store: new PrismaConnectionStore(db),
    encryptionKey: settings.paystackKeyEncryptionKey,
    createClient: (secretKey) => createPaystackClient({ secretKey, baseUrl: settings.paystackBaseUrl }),
  });
  const reconciliationQueue = createReconciliationQueue({ connection });
  const reconciliationWorker = startReconciliationWorker({
    connection,
    handle: createReconciliationJobHandler({
      reconcile: createReconcileBusiness({
        store: reconciliationStore,
        clientFor: (businessId) => connections.clientFor(businessId),
        periodDays: settings.periodDays,
      }),
      store: reconciliationStore,
      queue: reconciliationQueue,
    }),
  });
  reconciliationQueue
    .scheduleDaily(settings.cron)
    .then(() => console.log(`Reconciliation: daily at "${settings.cron}" (Africa/Accra), ${settings.periodDays} days back`))
    .catch((error: Error) => console.error(`Could not schedule reconciliation: ${error.message}`));
  return { queue: reconciliationQueue, worker: reconciliationWorker };
}

const reconciliation = startReconciliation(config.reconciliation);

async function sweep(): Promise<void> {
  try {
    const count = await sweepWaitingEvents({ store, queue });
    if (count > 0) console.info(`Re-queued ${count} waiting Paystack event(s).`);
  } catch (error) {
    console.error(`Sweep for waiting Paystack events failed: ${(error as Error).message}`);
  }
}

// Once at startup, to pick up whatever arrived while no worker was running, then periodically.
void sweep();
const sweepTimer = setInterval(() => void sweep(), SWEEP_INTERVAL_MS);

worker.on("ready", () => {
  console.log(`akonta-worker posting Paystack events (concurrency ${config.concurrency})`);
});

let stopping = false;

/** Lets running jobs finish before closing connections, so no job is cut off mid-post. */
function shutdown(signal: NodeJS.Signals): void {
  if (stopping) return;
  stopping = true;
  console.log(`${signal} received, finishing running jobs`);
  clearInterval(sweepTimer);
  void Promise.allSettled([worker.close(), reconciliation?.worker.close()])
    .then(() => Promise.allSettled([queue.close(), reconciliation?.queue.close(), disconnectPrisma()]))
    .finally(() => process.exit(0));
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
