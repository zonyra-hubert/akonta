import type { Job, Worker } from "bullmq";
import type { ErrorReporter } from "./error-reporter.js";

/** True once BullMQ will not retry the job again: its last attempt has failed. */
export function isFinalAttempt(job: Pick<Job, "attemptsMade" | "opts">): boolean {
  return job.attemptsMade >= (job.opts.attempts ?? 1);
}

/**
 * Reports jobs that failed for good. Attempts that will be retried are only logged: a database
 * restart would otherwise page someone for every event in flight. A failure with no job (BullMQ
 * lost it) is always reported.
 */
export function reportFinalJobFailures(worker: Worker, reporter: ErrorReporter, queue: string): void {
  worker.on("failed", (job, error) => {
    if (job && !isFinalAttempt(job)) return;
    reporter.capture(error, { tags: { queue, job: job?.name ?? "unknown" } });
  });
}
