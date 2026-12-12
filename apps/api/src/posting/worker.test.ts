import { PaystackEventStatus } from "@akonta/db";
import { UnrecoverableError } from "bullmq";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProcessOutcome } from "./process-paystack-event.js";
import { InMemoryPostingStore } from "./posting-store.js";
import { InMemoryPaystackEventQueue } from "./queue.js";
import { createGiveUpHandler, createPaystackEventJobHandler, sweepWaitingEvents, type WorkerLog } from "./worker.js";

type LogMethod = (...args: unknown[]) => void;
let log: { [K in keyof WorkerLog]: ReturnType<typeof vi.fn<LogMethod>> };

beforeEach(() => {
  log = { info: vi.fn<LogMethod>(), warn: vi.fn<LogMethod>(), error: vi.fn<LogMethod>() };
});

function addEvent(store: InMemoryPostingStore, id: string, receivedAt = new Date("2026-12-12T10:00:00Z")) {
  return store.addEvent({ id, businessId: "biz_1", eventType: "charge.success", reference: id, payload: {}, receivedAt });
}

describe("createPaystackEventJobHandler", () => {
  it("processes the event the job names and logs the outcome", async () => {
    const outcome: ProcessOutcome = { kind: "posted", paymentId: "pay_1", journalEntryId: "je_1", entryCreated: true };
    const process = vi.fn(async () => outcome);
    const handle = createPaystackEventJobHandler(process, log);

    expect(await handle({ eventId: "evt_1" })).toBe(outcome);
    expect(process).toHaveBeenCalledWith("evt_1");
    expect(log.info).toHaveBeenCalledWith("Paystack event evt_1: posted journal entry je_1 for payment pay_1");
  });

  it("logs a replayed entry differently from a new one", async () => {
    const handle = createPaystackEventJobHandler(
      async () => ({ kind: "posted", paymentId: "pay_1", journalEntryId: "je_1", entryCreated: false }),
      log,
    );
    await handle({ eventId: "evt_1" });
    expect(log.info).toHaveBeenCalledWith("Paystack event evt_1: journal entry je_1 already existed; payment pay_1 settled");
  });

  it("warns about events it had to mark FAILED", async () => {
    const handle = createPaystackEventJobHandler(async () => ({ kind: "failed", reason: "Amount mismatch." }), log);
    await handle({ eventId: "evt_1" });
    expect(log.warn).toHaveBeenCalledWith("Paystack event evt_1: FAILED (Amount mismatch.)");
  });

  it.each([undefined, null, {}, { eventId: "" }, { eventId: 42 }])(
    "refuses a malformed payload (%j) without retries",
    async (data) => {
      const process = vi.fn();
      const handle = createPaystackEventJobHandler(process, log);
      await expect(handle(data)).rejects.toBeInstanceOf(UnrecoverableError);
      expect(process).not.toHaveBeenCalled();
    },
  );

  it("lets processing errors through so BullMQ retries", async () => {
    const handle = createPaystackEventJobHandler(async () => Promise.reject(new Error("db down")), log);
    await expect(handle({ eventId: "evt_1" })).rejects.toThrow("db down");
  });
});

describe("createGiveUpHandler", () => {
  let store: InMemoryPostingStore;
  let giveUp: ReturnType<typeof createGiveUpHandler>;

  beforeEach(() => {
    store = new InMemoryPostingStore();
    addEvent(store, "evt_1");
    giveUp = createGiveUpHandler(store, log);
  });

  it("leaves the event alone while BullMQ still has attempts left", async () => {
    await giveUp({ data: { eventId: "evt_1" }, attemptsMade: 3, attempts: 8 }, new Error("db down"));

    expect(store.events[0]?.status).toBe(PaystackEventStatus.RECEIVED);
    expect(log.warn).toHaveBeenCalledWith("Paystack event evt_1: attempt 3 of 8 failed (db down); retrying.");
  });

  it("marks the event FAILED with the last error after the final attempt", async () => {
    await giveUp({ data: { eventId: "evt_1" }, attemptsMade: 8, attempts: 8 }, new Error("db down"));

    expect(store.events[0]).toMatchObject({
      status: PaystackEventStatus.FAILED,
      failureReason: "Gave up after 8 attempt(s): db down",
    });
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining("marked FAILED"));
  });

  it("gives up at once on an unrecoverable error", async () => {
    await giveUp({ data: { eventId: "evt_1" }, attemptsMade: 1, attempts: 8 }, new UnrecoverableError("bad job"));
    expect(store.events[0]?.status).toBe(PaystackEventStatus.FAILED);
  });

  it("does not overwrite an event another run already finished", async () => {
    await store.closeEvent("evt_1", { status: PaystackEventStatus.IGNORED });

    await giveUp({ data: { eventId: "evt_1" }, attemptsMade: 8, attempts: 8 }, new Error("late"));

    expect(store.events[0]?.status).toBe(PaystackEventStatus.IGNORED);
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining("already closed"));
  });

  it("only logs a failed job it cannot tie to an event", async () => {
    const close = vi.spyOn(store, "closeEvent");
    await giveUp(undefined, new Error("stalled"));
    await giveUp({ data: { nope: true }, attemptsMade: 8, attempts: 8 }, new Error("bad"));

    expect(close).not.toHaveBeenCalled();
    expect(log.error).toHaveBeenCalledTimes(2);
  });
});

describe("sweepWaitingEvents", () => {
  const now = () => new Date("2026-12-12T10:05:00Z");

  it("re-queues RECEIVED events older than the grace period, oldest first", async () => {
    const store = new InMemoryPostingStore();
    const queue = new InMemoryPaystackEventQueue();
    addEvent(store, "evt_new", new Date("2026-12-12T10:04:30Z"));
    addEvent(store, "evt_old", new Date("2026-12-12T09:00:00Z"));
    addEvent(store, "evt_mid", new Date("2026-12-12T10:01:00Z"));

    const count = await sweepWaitingEvents({ store, queue, graceMs: 60_000, now });

    expect(count).toBe(2);
    expect(queue.eventIds).toEqual(["evt_old", "evt_mid"]);
  });

  it("skips events that are no longer waiting", async () => {
    const store = new InMemoryPostingStore();
    const queue = new InMemoryPaystackEventQueue();
    addEvent(store, "evt_done");
    await store.closeEvent("evt_done", { status: PaystackEventStatus.IGNORED });

    expect(await sweepWaitingEvents({ store, queue, now })).toBe(0);
    expect(queue.eventIds).toEqual([]);
  });

  it("drains a backlog in batches of at most the limit", async () => {
    const store = new InMemoryPostingStore();
    const queue = new InMemoryPaystackEventQueue();
    for (let i = 0; i < 5; i += 1) addEvent(store, `evt_${i}`, new Date(Date.UTC(2026, 11, 12, 9, i)));

    expect(await sweepWaitingEvents({ store, queue, limit: 2, now })).toBe(2);
    expect(queue.eventIds).toEqual(["evt_0", "evt_1"]);
  });

  it("stops at the first enqueue failure so the next sweep tries again", async () => {
    const store = new InMemoryPostingStore();
    const queue = new InMemoryPaystackEventQueue();
    addEvent(store, "evt_1");
    queue.failWith = new Error("Redis is down");

    await expect(sweepWaitingEvents({ store, queue, now })).rejects.toThrow("Redis is down");
  });
});
