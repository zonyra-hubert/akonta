import { EventEmitter } from "node:events";
import type { Worker } from "bullmq";
import { describe, expect, it } from "vitest";
import { recordingReporter } from "../testing/reporter.js";
import { isFinalAttempt, reportFinalJobFailures } from "./job-failures.js";

describe("isFinalAttempt", () => {
  it("is true once the attempts are used up, and for jobs without retries", () => {
    expect(isFinalAttempt({ attemptsMade: 3, opts: { attempts: 8 } })).toBe(false);
    expect(isFinalAttempt({ attemptsMade: 8, opts: { attempts: 8 } })).toBe(true);
    expect(isFinalAttempt({ attemptsMade: 1, opts: {} })).toBe(true);
  });
});

describe("reportFinalJobFailures", () => {
  function setup() {
    const worker = new EventEmitter();
    const reporter = recordingReporter();
    reportFinalJobFailures(worker as unknown as Worker, reporter, "paystack-events");
    return { worker, reporter };
  }

  it("reports a job whose last attempt failed, tagged with its queue and name", () => {
    const { worker, reporter } = setup();
    const error = new Error("ledger down");
    worker.emit("failed", { name: "post-paystack-event", attemptsMade: 8, opts: { attempts: 8 } }, error);
    expect(reporter.reports).toEqual([{ error, context: { tags: { queue: "paystack-events", job: "post-paystack-event" } } }]);
  });

  it("only logs attempts that will be retried", () => {
    const { worker, reporter } = setup();
    worker.emit("failed", { name: "post-paystack-event", attemptsMade: 2, opts: { attempts: 8 } }, new Error("blip"));
    expect(reporter.reports).toEqual([]);
  });

  it("reports a failure BullMQ could not tie to a job", () => {
    const { worker, reporter } = setup();
    worker.emit("failed", undefined, new Error("lost"));
    expect(reporter.reports[0]?.context).toEqual({ tags: { queue: "paystack-events", job: "unknown" } });
  });
});
