import { PaystackError } from "@akonta/paystack";
import { Queue, UnrecoverableError, Worker, type JobsOptions } from "bullmq";
import { z } from "zod";
import { PaystackConnectionError } from "../paystack/connection-service.js";
import type { QueueConnection } from "../posting/queue.js";
import type { WorkerLog } from "../posting/worker.js";
import type { ReconcileBusiness, ReconciliationSummary } from "./reconcile-business.js";
import type { ReconciliationStore } from "./reconciliation-store.js";

/** The BullMQ queue reconciliation jobs run on, separate from webhook posting. */
export const RECONCILIATION_QUEUE = "reconciliation";
/** Reconciles one business. */
export const RECONCILE_BUSINESS_JOB = "reconcile-business";
/** Queues a {@link RECONCILE_BUSINESS_JOB} for every business with Paystack connected. */
export const RECONCILE_ALL_JOB = "reconcile-all";
/** The id of the repeating schedule that adds a {@link RECONCILE_ALL_JOB}. */
export const DAILY_SCHEDULER_ID = "reconcile-all-daily";

/** 06:00 every day in Ghana: after Paystack's overnight settlements, before the owner's day. */
export const DEFAULT_RECONCILIATION_CRON = "0 6 * * *";
export const RECONCILIATION_TIME_ZONE = "Africa/Accra";

export const reconcileBusinessJobSchema = z.object({ businessId: z.string().min(1).max(64) });
export type ReconcileBusinessJob = z.infer<typeof reconcileBusinessJobSchema>;

/**
 * Three tries a few minutes apart ride out a short Paystack outage; each try records its own
 * run, so the history shows the failures too. Finished jobs are removed so the same business
 * can be queued again; the runs table keeps the outcome.
 */
export const RECONCILE_BUSINESS_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential", delay: 60_000 },
  removeOnComplete: true,
  removeOnFail: true,
} as const satisfies JobsOptions;

/**
 * One job per business at a time: while one is waiting, running or between retries, queueing
 * the business again adds nothing. BullMQ job ids may not contain ":".
 */
export function reconcileJobId(businessId: string): string {
  return `reconcile-${businessId}`;
}

/** The producer side, as the API and the fan-out job see it. */
export interface ReconciliationQueue {
  /** Asks for a run for one business. Resolves once Redis has the job (or already had it). */
  enqueueBusiness(businessId: string): Promise<void>;
  close(): Promise<void>;
}

/** The production queue, backed by BullMQ and Redis. */
export function createReconciliationQueue({
  connection,
  prefix,
  onError = (error) => console.error(`Reconciliation queue: ${error.message}`),
}: QueueConnection & {
  /** Connection-level errors (Redis gone away). Defaults to console.error. */
  readonly onError?: (error: Error) => void;
}): ReconciliationQueue & {
  readonly queue: Queue;
  /** Adds (or updates) the daily schedule that reconciles every connected business. */
  scheduleDaily(cron?: string): Promise<void>;
} {
  const queue = new Queue(RECONCILIATION_QUEUE, { connection, ...(prefix ? { prefix } : {}) });
  queue.on("error", onError);
  return {
    queue,
    async enqueueBusiness(businessId) {
      const job: ReconcileBusinessJob = reconcileBusinessJobSchema.parse({ businessId });
      await queue.add(RECONCILE_BUSINESS_JOB, job, { ...RECONCILE_BUSINESS_JOB_OPTIONS, jobId: reconcileJobId(businessId) });
    },
    async scheduleDaily(cron = DEFAULT_RECONCILIATION_CRON) {
      // Upserting is idempotent, so every worker can call this at startup without duplicates.
      await queue.upsertJobScheduler(
        DAILY_SCHEDULER_ID,
        { pattern: cron, tz: RECONCILIATION_TIME_ZONE },
        { name: RECONCILE_ALL_JOB, opts: { removeOnComplete: true, removeOnFail: { count: 30 } } },
      );
    },
    close: () => queue.close(),
  };
}

/** Records what was queued, for unit tests. Duplicates collapse, as with BullMQ job ids. */
export class InMemoryReconciliationQueue implements ReconciliationQueue {
  readonly businessIds: string[] = [];
  failWith: Error | undefined;

  async enqueueBusiness(businessId: string): Promise<void> {
    if (this.failWith) throw this.failWith;
    if (!this.businessIds.includes(businessId)) this.businessIds.push(businessId);
  }

  async close(): Promise<void> {}
}

export type ReconciliationJobResult =
  | { readonly kind: "fanned-out"; readonly queued: number }
  | { readonly kind: "reconciled"; readonly summary: ReconciliationSummary };

export interface ReconciliationJobHandlerOptions {
  readonly reconcile: ReconcileBusiness;
  readonly store: Pick<ReconciliationStore, "listConnectedBusinessIds">;
  readonly queue: Pick<ReconciliationQueue, "enqueueBusiness">;
  readonly log?: WorkerLog;
}

/**
 * Runs one reconciliation job by name.
 *
 * Failures a retry cannot fix (Paystack disconnected, the key revoked, a malformed job) are
 * thrown as UnrecoverableError so BullMQ stops; anything else is left to its retries.
 */
export function createReconciliationJobHandler({ reconcile, store, queue, log = console }: ReconciliationJobHandlerOptions) {
  return async (name: string, data: unknown): Promise<ReconciliationJobResult> => {
    if (name === RECONCILE_ALL_JOB) {
      const businessIds = await store.listConnectedBusinessIds();
      for (const businessId of businessIds) await queue.enqueueBusiness(businessId);
      log.info(`Queued reconciliation for ${businessIds.length} business(es).`);
      return { kind: "fanned-out", queued: businessIds.length };
    }
    if (name !== RECONCILE_BUSINESS_JOB) throw new UnrecoverableError(`Unknown reconciliation job "${name}".`);

    const job = reconcileBusinessJobSchema.safeParse(data);
    if (!job.success) throw new UnrecoverableError("The job has no valid businessId.");
    try {
      const summary = await reconcile(job.data.businessId);
      const line =
        `Reconciled business ${summary.businessId}: ${summary.settlementsChecked} settlement(s), ` +
        `${summary.transactionsChecked} transaction(s), ${summary.issueCount} issue(s).`;
      if (summary.issueCount > 0) log.warn(line);
      else log.info(line);
      return { kind: "reconciled", summary };
    } catch (error) {
      if (!isRetryable(error)) {
        throw new UnrecoverableError(`Reconciliation for ${job.data.businessId} cannot succeed: ${(error as Error).message}`);
      }
      throw error;
    }
  };
}

/** A disconnected or rejected key stays that way until the owner acts; retrying is pointless. */
function isRetryable(error: unknown): boolean {
  if (error instanceof PaystackConnectionError) return false;
  if (error instanceof PaystackError) return error.code === "UNAVAILABLE";
  return true;
}

export interface StartReconciliationWorkerOptions extends QueueConnection {
  readonly handle: ReturnType<typeof createReconciliationJobHandler>;
  readonly log?: WorkerLog;
}

/**
 * Starts the BullMQ worker for reconciliation jobs. One job at a time: runs are not urgent and
 * each one walks Paystack's API, which rate-limits.
 */
export function startReconciliationWorker({ connection, prefix, handle, log = console }: StartReconciliationWorkerOptions): Worker {
  const worker = new Worker(RECONCILIATION_QUEUE, (job) => handle(job.name, job.data), {
    connection,
    ...(prefix ? { prefix } : {}),
    concurrency: 1,
  });
  worker.on("failed", (job, error) => {
    log.error(`Reconciliation job ${job?.id ?? "?"} (${job?.name ?? "?"}) failed: ${error.message}`);
  });
  worker.on("error", (error) => log.error(`Reconciliation worker: ${error.message}`));
  return worker;
}
