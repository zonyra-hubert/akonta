import { PaystackEventStatus } from "@akonta/db";
import { UnrecoverableError, Worker } from "bullmq";
import type { ProcessOutcome, ProcessPaystackEvent } from "./process-paystack-event.js";
import type { PostingStore } from "./posting-store.js";
import {
  PAYSTACK_EVENTS_QUEUE,
  paystackEventJobSchema,
  type PaystackEventQueue,
  type QueueConnection,
} from "./queue.js";

/** Where the worker reports what it did. `console` in production, a spy in tests. */
export type WorkerLog = Pick<Console, "info" | "warn" | "error">;

/** Jobs processed at once. Posting is a few short queries, so a handful keeps up easily. */
export const DEFAULT_WORKER_CONCURRENCY = 5;

/** How old a RECEIVED event must be before the sweep re-queues it; younger ones are in flight. */
export const DEFAULT_SWEEP_GRACE_MS = 60_000;
/** Most events re-queued per sweep, so a large backlog drains in steps. */
export const DEFAULT_SWEEP_LIMIT = 500;

/**
 * Runs one job: checks its payload and processes the event it names.
 *
 * A malformed payload can never succeed, so it is thrown as BullMQ's UnrecoverableError and
 * not retried. Anything the processor throws is left to BullMQ's retries.
 */
export function createPaystackEventJobHandler(process: ProcessPaystackEvent, log: WorkerLog = console) {
  return async (data: unknown): Promise<ProcessOutcome> => {
    const job = paystackEventJobSchema.safeParse(data);
    if (!job.success) throw new UnrecoverableError("The job has no valid eventId.");

    const outcome = await process(job.data.eventId);
    const line = `Paystack event ${job.data.eventId}: ${describe(outcome)}`;
    if (outcome.kind === "failed") log.warn(line);
    else log.info(line);
    return outcome;
  };
}

/** A job BullMQ reports as failed, reduced to what the give-up handler needs. */
export interface FailedJob {
  readonly data: unknown;
  readonly attemptsMade: number;
  /** The job's configured attempts. */
  readonly attempts: number;
}

/**
 * Called whenever a job attempt throws. Once BullMQ has no attempts left, the event is marked
 * FAILED with the last error, so it stops looking like it is still on its way and shows up for
 * a person to look at. Earlier attempts are only logged; BullMQ will try again.
 */
export function createGiveUpHandler(store: Pick<PostingStore, "closeEvent">, log: WorkerLog = console) {
  return async (job: FailedJob | undefined, error: Error): Promise<void> => {
    const parsed = paystackEventJobSchema.safeParse(job?.data);
    if (!job || !parsed.success) {
      log.error(`Paystack event job failed without a usable event id: ${error.message}`);
      return;
    }
    const { eventId } = parsed.data;
    if (job.attemptsMade < job.attempts && !(error instanceof UnrecoverableError)) {
      log.warn(`Paystack event ${eventId}: attempt ${job.attemptsMade} of ${job.attempts} failed (${error.message}); retrying.`);
      return;
    }
    const reason = `Gave up after ${job.attemptsMade} attempt(s): ${error.message}`;
    const closed = await store.closeEvent(eventId, { status: PaystackEventStatus.FAILED, reason });
    log.error(`Paystack event ${eventId}: ${closed ? "marked FAILED" : "already closed"}. ${reason}`);
  };
}

export interface SweepOptions {
  readonly store: Pick<PostingStore, "listWaitingEventIds">;
  readonly queue: Pick<PaystackEventQueue, "enqueue">;
  readonly graceMs?: number;
  readonly limit?: number;
  readonly now?: () => Date;
}

/**
 * Re-queues events that are still RECEIVED a while after they arrived: their job was lost
 * between the database write and Redis (an enqueue timeout, a Redis restart without
 * persistence). Postgres says what still needs doing, so the queue can always be rebuilt from
 * it. Re-queueing an event whose job does exist is harmless: the job id is the event id.
 *
 * @returns how many events were queued.
 */
export async function sweepWaitingEvents({
  store,
  queue,
  graceMs = DEFAULT_SWEEP_GRACE_MS,
  limit = DEFAULT_SWEEP_LIMIT,
  now = () => new Date(),
}: SweepOptions): Promise<number> {
  const before = new Date(now().getTime() - graceMs);
  const ids = await store.listWaitingEventIds(before, limit);
  for (const id of ids) await queue.enqueue(id);
  return ids.length;
}

export interface StartWorkerOptions extends QueueConnection {
  readonly process: ProcessPaystackEvent;
  readonly store: Pick<PostingStore, "closeEvent">;
  readonly concurrency?: number;
  readonly log?: WorkerLog;
}

/** Starts a BullMQ worker that posts queued Paystack events. Close it to stop. */
export function startPaystackEventWorker({
  connection,
  prefix,
  process,
  store,
  concurrency = DEFAULT_WORKER_CONCURRENCY,
  log = console,
}: StartWorkerOptions): Worker {
  const handle = createPaystackEventJobHandler(process, log);
  const giveUp = createGiveUpHandler(store, log);

  const worker = new Worker(PAYSTACK_EVENTS_QUEUE, (job) => handle(job.data), {
    connection,
    ...(prefix ? { prefix } : {}),
    concurrency,
  });

  worker.on("failed", (job, error) => {
    const failed = job && { data: job.data, attemptsMade: job.attemptsMade, attempts: job.opts.attempts ?? 1 };
    giveUp(failed, error).catch((closeError: unknown) =>
      log.error(`Could not record the failure of a Paystack event job: ${String(closeError)}`),
    );
  });
  worker.on("error", (error) => log.error(`Paystack event worker: ${error.message}`));
  return worker;
}

function describe(outcome: ProcessOutcome): string {
  switch (outcome.kind) {
    case "posted":
      return outcome.entryCreated
        ? `posted journal entry ${outcome.journalEntryId} for payment ${outcome.paymentId}`
        : `journal entry ${outcome.journalEntryId} already existed; payment ${outcome.paymentId} settled`;
    case "ignored":
      return `ignored (${outcome.reason})`;
    case "failed":
      return `FAILED (${outcome.reason})`;
    case "skipped":
      return `skipped (${outcome.reason})`;
  }
}
