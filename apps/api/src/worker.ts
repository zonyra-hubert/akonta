/**
 * The payment-posting worker: a separate process from the API that takes stored Paystack events
 * off the queue and books them in the ledger. Run it next to the API (`pnpm dev:worker`); run
 * more than one for throughput, since every step is idempotent and Postgres arbitrates races.
 */
import { disconnectPrisma, getPrisma } from "@akonta/db";
import { PrismaLedgerRepository, createLedgerService } from "@akonta/ledger";
import { loadWorkerConfig } from "./config.js";
import { createProcessPaystackEvent } from "./posting/process-paystack-event.js";
import { PrismaPostingStore } from "./posting/posting-store.js";
import { createPaystackEventQueue, redisConnection } from "./posting/queue.js";
import { startPaystackEventWorker, sweepWaitingEvents } from "./posting/worker.js";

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
  void worker
    .close()
    .then(() => Promise.allSettled([queue.close(), disconnectPrisma()]))
    .finally(() => process.exit(0));
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
