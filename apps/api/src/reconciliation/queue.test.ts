import { randomUUID } from "node:crypto";
import { ReconciliationRunStatus } from "@akonta/db";
import { PaystackError } from "@akonta/paystack";
import { UnrecoverableError } from "bullmq";
import { describe, expect, it, vi } from "vitest";
import { PaystackConnectionError } from "../paystack/connection-service.js";
import { redisConnection } from "../posting/queue.js";
import type { ReconciliationSummary } from "./reconcile-business.js";
import {
  DAILY_SCHEDULER_ID,
  InMemoryReconciliationQueue,
  RECONCILE_ALL_JOB,
  RECONCILE_BUSINESS_JOB,
  RECONCILIATION_TIME_ZONE,
  createReconciliationJobHandler,
  createReconciliationQueue,
  reconcileBusinessJobSchema,
  reconcileJobId,
} from "./queue.js";

const summary = (businessId: string, issueCount = 0): ReconciliationSummary => ({
  runId: "run_1",
  businessId,
  status: ReconciliationRunStatus.COMPLETED,
  settlementsChecked: 1,
  transactionsChecked: 2,
  issueCount,
});

function handlerWith(reconcile: (businessId: string) => Promise<ReconciliationSummary>, connected = ["biz_1", "biz_2"]) {
  const queue = new InMemoryReconciliationQueue();
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const handle = createReconciliationJobHandler({
    reconcile: vi.fn(reconcile),
    store: { listConnectedBusinessIds: async () => connected },
    queue,
    log,
  });
  return { handle, queue, log };
}

describe("reconcileBusinessJobSchema and reconcileJobId", () => {
  it("accepts a business id and nothing empty or oversized", () => {
    expect(reconcileBusinessJobSchema.safeParse({ businessId: "biz_1" }).success).toBe(true);
    expect(reconcileBusinessJobSchema.safeParse({ businessId: "" }).success).toBe(false);
    expect(reconcileBusinessJobSchema.safeParse({ businessId: "x".repeat(65) }).success).toBe(false);
  });

  it("builds a job id BullMQ accepts (no colons), one per business", () => {
    expect(reconcileJobId("cmbiz123")).toBe("reconcile-cmbiz123");
    expect(reconcileJobId("cmbiz123")).not.toContain(":");
  });
});

describe("createReconciliationJobHandler", () => {
  it("fans the daily job out to every connected business", async () => {
    const { handle, queue } = handlerWith(async (id) => summary(id));
    await expect(handle(RECONCILE_ALL_JOB, undefined)).resolves.toEqual({ kind: "fanned-out", queued: 2 });
    expect(queue.businessIds).toEqual(["biz_1", "biz_2"]);
  });

  it("reconciles the business a job names and logs what it found", async () => {
    const { handle, log } = handlerWith(async (id) => summary(id));
    await expect(handle(RECONCILE_BUSINESS_JOB, { businessId: "biz_1" })).resolves.toEqual({
      kind: "reconciled",
      summary: summary("biz_1"),
    });
    expect(log.info).toHaveBeenCalledWith(expect.stringContaining("0 issue(s)"));
  });

  it("warns when a run flags issues", async () => {
    const { handle, log } = handlerWith(async (id) => summary(id, 3));
    await handle(RECONCILE_BUSINESS_JOB, { businessId: "biz_1" });
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("3 issue(s)"));
  });

  it("refuses malformed jobs and unknown job names without retrying", async () => {
    const { handle } = handlerWith(async (id) => summary(id));
    await expect(handle(RECONCILE_BUSINESS_JOB, { businessId: 42 })).rejects.toBeInstanceOf(UnrecoverableError);
    await expect(handle("reconcile-everything", {})).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it("leaves Paystack outages and unexpected errors to BullMQ's retries", async () => {
    const outage = new PaystackError("UNAVAILABLE", "timeout");
    await expect(handlerWith(async () => Promise.reject(outage)).handle(RECONCILE_BUSINESS_JOB, { businessId: "biz_1" })).rejects.toBe(outage);
    const bug = new Error("boom");
    await expect(handlerWith(async () => Promise.reject(bug)).handle(RECONCILE_BUSINESS_JOB, { businessId: "biz_1" })).rejects.toBe(bug);
  });

  it.each([
    new PaystackConnectionError("NOT_CONNECTED", "Connect Paystack before taking payments."),
    new PaystackError("AUTHENTICATION_FAILED", "Invalid key", 401),
    new PaystackError("TOO_MANY_PAGES", "long"),
  ])("stops retrying when a retry cannot help: %s", async (error) => {
    const { handle } = handlerWith(async () => Promise.reject(error));
    await expect(handle(RECONCILE_BUSINESS_JOB, { businessId: "biz_1" })).rejects.toBeInstanceOf(UnrecoverableError);
  });
});

const redisUrl = process.env.TEST_REDIS_URL;

describe.skipIf(!redisUrl)("createReconciliationQueue (Redis)", () => {
  it("keeps one job per business however often it is queued", async () => {
    const queue = createReconciliationQueue({ connection: redisConnection(redisUrl!), prefix: `test-${randomUUID()}` });
    try {
      await queue.enqueueBusiness("biz_1");
      await queue.enqueueBusiness("biz_1");
      await queue.enqueueBusiness("biz_2");
      const jobs = await queue.queue.getJobs(["waiting"]);
      expect(jobs.map((job) => job.id).sort()).toEqual([reconcileJobId("biz_1"), reconcileJobId("biz_2")]);
      expect(jobs.every((job) => job.name === RECONCILE_BUSINESS_JOB)).toBe(true);
    } finally {
      await queue.queue.obliterate({ force: true });
      await queue.close();
    }
  });

  it("schedules the daily fan-out once, in Ghana time, however many workers start", async () => {
    const queue = createReconciliationQueue({ connection: redisConnection(redisUrl!), prefix: `test-${randomUUID()}` });
    try {
      await queue.scheduleDaily();
      await queue.scheduleDaily("30 5 * * *");
      const schedulers = await queue.queue.getJobSchedulers();
      expect(schedulers).toHaveLength(1);
      expect(schedulers[0]).toMatchObject({ key: DAILY_SCHEDULER_ID, name: RECONCILE_ALL_JOB, pattern: "30 5 * * *", tz: RECONCILIATION_TIME_ZONE });
    } finally {
      await queue.queue.obliterate({ force: true });
      await queue.close();
    }
  });
});
