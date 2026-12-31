import { Queue, type ConnectionOptions, type JobsOptions } from "bullmq";
import { z } from "zod";

/** The BullMQ queue that carries stored Paystack events to the posting worker. */
export const PAYSTACK_EVENTS_QUEUE = "paystack-events";
/** The one job type on that queue. */
export const POST_PAYSTACK_EVENT_JOB = "post-paystack-event";

/**
 * A job carries only the id of a stored event, never the event itself: Postgres is the source
 * of truth, and the job is just a nudge to go and process that row.
 */
export const paystackEventJobSchema = z.object({ eventId: z.string().min(1).max(64) });
export type PaystackEventJob = z.infer<typeof paystackEventJobSchema>;

/**
 * Retries with exponential backoff (5s, 10s, 20s … about 10 minutes in all) ride out a database
 * restart or deploy; after that the event is marked FAILED for a person to look at. Finished
 * jobs are trimmed, since the event row keeps the outcome.
 */
export const PAYSTACK_EVENT_JOB_OPTIONS = {
  attempts: 8,
  backoff: { type: "exponential", delay: 5_000 },
  removeOnComplete: { age: 24 * 60 * 60, count: 10_000 },
  removeOnFail: { age: 7 * 24 * 60 * 60 },
} as const satisfies JobsOptions;

/** How long the webhook request waits for Redis before giving up (and letting Paystack retry). */
export const DEFAULT_ENQUEUE_TIMEOUT_MS = 3_000;

/** Where BullMQ keeps its data. `prefix` namespaces the keys, e.g. per test run. */
export interface QueueConnection {
  readonly connection: ConnectionOptions;
  readonly prefix?: string;
}

/**
 * BullMQ connection options for a Redis URL. Workers block on Redis and must retry commands
 * forever (BullMQ requires `maxRetriesPerRequest: null`), so the same options suit both sides.
 */
export function redisConnection(url: string): ConnectionOptions {
  return { url, maxRetriesPerRequest: null };
}

/** The producer side, as the webhook receiver sees it. */
export interface PaystackEventQueue {
  /**
   * Asks the worker to process a stored event. Idempotent: the job id is the event id, so
   * enqueueing an event that is already waiting or running adds nothing.
   *
   * @throws when Redis does not accept the job within the timeout.
   */
  enqueue(eventId: string): Promise<void>;
  close(): Promise<void>;
}

export interface BullMqEventQueueOptions extends QueueConnection {
  readonly timeoutMs?: number;
  /** Connection-level errors (Redis gone away). Defaults to console.error. */
  readonly onError?: (error: Error) => void;
}

/** The production queue, backed by BullMQ and Redis. */
export function createPaystackEventQueue({
  connection,
  prefix,
  timeoutMs = DEFAULT_ENQUEUE_TIMEOUT_MS,
  onError = (error) => console.error(`Paystack event queue: ${error.message}`),
}: BullMqEventQueueOptions): PaystackEventQueue & { readonly queue: Queue } {
  const queue = new Queue(PAYSTACK_EVENTS_QUEUE, {
    connection,
    ...(prefix ? { prefix } : {}),
    defaultJobOptions: PAYSTACK_EVENT_JOB_OPTIONS,
  });
  // Without a listener, a dropped Redis connection would be an unhandled 'error' event and crash
  // the API. Enqueue calls still fail (and time out) on their own, so logging is enough here.
  queue.on("error", onError);
  return {
    queue,
    async enqueue(eventId) {
      const job: PaystackEventJob = paystackEventJobSchema.parse({ eventId });
      await withTimeout(
        queue.add(POST_PAYSTACK_EVENT_JOB, job, { jobId: eventId }),
        timeoutMs,
        `Redis did not accept the job for event ${eventId} within ${timeoutMs}ms.`,
      );
    },
    close: () => queue.close(),
  };
}

/** Records what was enqueued, for unit tests. Duplicate ids are collapsed, as BullMQ would. */
export class InMemoryPaystackEventQueue implements PaystackEventQueue {
  readonly eventIds: string[] = [];
  /** When set, every enqueue fails with this error instead. */
  failWith: Error | undefined;

  async enqueue(eventId: string): Promise<void> {
    if (this.failWith) throw this.failWith;
    if (!this.eventIds.includes(eventId)) this.eventIds.push(eventId);
  }

  async close(): Promise<void> {}
}

async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
