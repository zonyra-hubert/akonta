import { afterEach, describe, expect, it, vi } from "vitest";
import {
  InMemoryPaystackEventQueue,
  PAYSTACK_EVENT_JOB_OPTIONS,
  createPaystackEventQueue,
  paystackEventJobSchema,
  redisConnection,
} from "./queue.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("paystackEventJobSchema", () => {
  it("accepts an event id and nothing empty or oversized", () => {
    expect(paystackEventJobSchema.parse({ eventId: "cmabc123" })).toEqual({ eventId: "cmabc123" });
    expect(paystackEventJobSchema.safeParse({ eventId: "" }).success).toBe(false);
    expect(paystackEventJobSchema.safeParse({ eventId: "x".repeat(65) }).success).toBe(false);
    expect(paystackEventJobSchema.safeParse({}).success).toBe(false);
  });
});

describe("PAYSTACK_EVENT_JOB_OPTIONS", () => {
  it("retries with exponential backoff for roughly ten minutes", () => {
    const { attempts, backoff } = PAYSTACK_EVENT_JOB_OPTIONS;
    const totalWaitMs = Array.from({ length: attempts - 1 }, (_, retry) => backoff.delay * 2 ** retry).reduce(
      (sum, wait) => sum + wait,
      0,
    );
    expect(totalWaitMs).toBeGreaterThan(5 * 60_000);
    expect(totalWaitMs).toBeLessThan(15 * 60_000);
  });
});

describe("redisConnection", () => {
  it("lets blocking worker commands retry forever, as BullMQ requires", () => {
    expect(redisConnection("redis://localhost:6379")).toEqual({
      url: "redis://localhost:6379",
      maxRetriesPerRequest: null,
    });
  });
});

describe("createPaystackEventQueue", () => {
  it("gives up after the timeout when Redis is unreachable, instead of hanging the webhook", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const queue = createPaystackEventQueue({
      connection: { ...redisConnection("redis://127.0.0.1:1"), retryStrategy: () => 50 },
      timeoutMs: 200,
    });
    try {
      await expect(queue.enqueue("evt_1")).rejects.toThrow(
        "Redis did not accept the job for event evt_1 within 200ms.",
      );
    } finally {
      await queue.close();
    }
  });
});

describe("InMemoryPaystackEventQueue", () => {
  it("collapses repeated ids, as BullMQ does with job ids", async () => {
    const queue = new InMemoryPaystackEventQueue();
    await queue.enqueue("evt_1");
    await queue.enqueue("evt_1");
    await queue.enqueue("evt_2");
    expect(queue.eventIds).toEqual(["evt_1", "evt_2"]);
  });
});
