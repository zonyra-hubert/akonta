/**
 * End to end: a signed Paystack webhook goes in over HTTP, through BullMQ on real Redis, to the
 * worker, and comes out as journal rows in real PostgreSQL. Only Paystack itself is faked.
 *
 * Skipped unless both TEST_DATABASE_URL (wiped, see src/testing/database.ts) and TEST_REDIS_URL
 * are set. Each run namespaces its BullMQ keys with a random prefix and deletes them afterwards,
 * but use a Redis database nothing else relies on, e.g. redis://localhost:6379/15.
 */
import { randomBytes, randomUUID } from "node:crypto";
import {
  EntrySide,
  PaymentStatus,
  PaystackEventStatus,
  createPrismaClient,
  defaultAccountsFor,
  type PrismaClient,
} from "@akonta/db";
import { PrismaLedgerRepository, createLedgerService } from "@akonta/ledger";
import type { Worker } from "bullmq";
import type { Express } from "express";
import type pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { createPaystackConnections } from "../paystack/connection-service.js";
import { PrismaConnectionStore } from "../paystack/connection-store.js";
import { claimTestDatabase } from "../testing/database.js";
import { FakePaystack, TEST_SECRET_KEY } from "../testing/paystack.js";
import { chargeSuccessEvent, signedDelivery } from "../testing/webhooks.js";
import { PrismaPaystackEventStore } from "../webhooks/event-store.js";
import { createReceivePaystackWebhook } from "../webhooks/receive-paystack-webhook.js";
import { createProcessPaystackEvent } from "./process-paystack-event.js";
import { PrismaPostingStore } from "./posting-store.js";
import { createPaystackEventQueue, redisConnection } from "./queue.js";
import { startPaystackEventWorker, sweepWaitingEvents } from "./worker.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const redisUrl = process.env.TEST_REDIS_URL;

const silent = { info: () => {}, warn: () => {}, error: () => {} };

describe.skipIf(!databaseUrl || !redisUrl)("Paystack webhook to ledger (PostgreSQL + Redis)", () => {
  let lock: pg.Client | undefined;
  let db: PrismaClient;
  let app: Express;
  let queue: ReturnType<typeof createPaystackEventQueue>;
  let worker: Worker;
  let store: PrismaPostingStore;
  let businessId: string;

  beforeAll(async () => {
    lock = await claimTestDatabase(databaseUrl!);
    db = createPrismaClient(databaseUrl);

    ({ id: businessId } = await db.business.create({ data: { name: "Ama's Kitchen" } }));
    await db.account.createMany({ data: defaultAccountsFor(businessId) });

    const paystack = new FakePaystack();
    paystack.validKeys.add(TEST_SECRET_KEY);
    const connections = createPaystackConnections({
      store: new PrismaConnectionStore(db),
      encryptionKey: randomBytes(32),
      createClient: paystack.createClient,
    });
    await connections.connect(businessId, { secretKey: TEST_SECRET_KEY });

    const connection = redisConnection(redisUrl!);
    const prefix = `akonta-test-${randomUUID()}`;
    queue = createPaystackEventQueue({ connection, prefix });
    store = new PrismaPostingStore(db);

    app = createApp({
      databaseCheck: async () => {},
      webhooks: {
        receivePaystackWebhook: createReceivePaystackWebhook({
          connections,
          events: new PrismaPaystackEventStore(db),
          queue,
        }),
      },
    });

    worker = startPaystackEventWorker({
      connection,
      prefix,
      store,
      log: silent,
      process: createProcessPaystackEvent({ store, ledger: createLedgerService(new PrismaLedgerRepository(db)) }),
    });
    await worker.waitUntilReady();
  }, 60_000);

  afterAll(async () => {
    await worker?.close();
    await queue?.queue.obliterate({ force: true });
    await queue?.close();
    await db?.$disconnect();
    await lock?.end();
  });

  beforeEach(async () => {
    await db.payment.deleteMany();
    await db.journalEntry.deleteMany();
    await db.paystackEvent.deleteMany();
  });

  /** A charge.success for this business, with its own Paystack id and reference. */
  function charge(overrides: Record<string, unknown> = {}) {
    const id = Math.floor(Math.random() * 1e9);
    return chargeSuccessEvent({
      id,
      reference: `akt-e2e-${id}`,
      metadata: { akonta_business_id: businessId },
      ...overrides,
    });
  }

  function deliver(event: unknown) {
    const { rawBody, signature } = signedDelivery(event);
    return request(app)
      .post(`/webhooks/paystack/${businessId}`)
      .set("Content-Type", "application/json")
      .set("x-paystack-signature", signature)
      .send(rawBody.toString("utf8"));
  }

  /** Waits for the worker to finish the event stored for a reference. */
  async function settled(reference: string, timeoutMs = 15_000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const event = await db.paystackEvent.findFirst({ where: { businessId, reference } });
      if (event && event.status !== PaystackEventStatus.RECEIVED) return event;
      if (Date.now() > deadline) throw new Error(`Event for ${reference} was not processed in ${timeoutMs}ms`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  async function trialBalance() {
    const lines = await db.journalLine.findMany({ where: { entry: { businessId } } });
    const total = (side: EntrySide) =>
      lines.filter((line) => line.side === side).reduce((sum, line) => sum + line.amountPesewas, 0);
    return { debits: total(EntrySide.DEBIT), credits: total(EntrySide.CREDIT) };
  }

  it("turns a signed charge.success into one balanced journal entry", async () => {
    const event = charge();
    const reference = event.data.reference as string;
    const payment = await db.payment.create({
      data: { businessId, reference, amountPesewas: 2_500, payerEmail: "ama@example.com" },
    });

    const response = await deliver(event);
    expect(response.status).toBe(200);

    expect((await settled(reference)).status).toBe(PaystackEventStatus.PROCESSED);
    const entry = await db.journalEntry.findFirstOrThrow({
      where: { businessId },
      include: { lines: { include: { account: true } } },
    });
    expect(entry.idempotencyKey).toBe(`paystack:charge.success:${reference}`);
    expect(
      entry.lines
        .map((line) => [line.account.code, line.side, line.amountPesewas])
        .sort(([a], [b]) => String(a).localeCompare(String(b))),
    ).toEqual([
      ["1010", EntrySide.DEBIT, 2_451],
      ["4000", EntrySide.CREDIT, 2_500],
      ["6100", EntrySide.DEBIT, 49],
    ]);
    expect(await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({
      status: PaymentStatus.SUCCESS,
      journalEntryId: entry.id,
      feesPesewas: 49,
    });
    expect(await trialBalance()).toEqual({ debits: 2_500, credits: 2_500 });
  });

  it("never double-posts, however many times and however concurrently Paystack retries", async () => {
    const event = charge();
    const reference = event.data.reference as string;

    const burst = await Promise.all(Array.from({ length: 5 }, () => deliver(event)));
    expect(burst.map((response) => response.status)).toEqual([200, 200, 200, 200, 200]);
    await settled(reference);

    const late = await deliver(event);
    expect(late.status).toBe(200);
    expect(late.body).toEqual({ received: true, duplicate: true });

    const [row] = await db.paystackEvent.findMany({ where: { businessId, reference } });
    expect(row?.deliveryCount).toBe(6);
    expect(await db.journalEntry.count({ where: { businessId } })).toBe(1);
    expect(await db.payment.count({ where: { businessId, reference } })).toBe(1);
    expect(await trialBalance()).toEqual({ debits: 2_500, credits: 2_500 });
  });

  it("books many different payments, each once, and the books still balance", async () => {
    const events = Array.from({ length: 10 }, (_, i) => charge({ amount: 1_000 * (i + 1), fees: 10 * (i + 1) }));

    await Promise.all(events.map((event) => deliver(event)));
    await Promise.all(events.map((event) => settled(event.data.reference as string)));

    expect(await db.journalEntry.count({ where: { businessId } })).toBe(10);
    expect(await trialBalance()).toEqual({ debits: 55_000, credits: 55_000 });
  });

  it("parks a charge that does not match its payment as FAILED instead of booking it", async () => {
    const event = charge();
    const reference = event.data.reference as string;
    await db.payment.create({ data: { businessId, reference, amountPesewas: 9_900, payerEmail: "ama@example.com" } });

    await deliver(event);
    const stored = await settled(reference);

    expect(stored.status).toBe(PaystackEventStatus.FAILED);
    expect(stored.failureReason).toMatch(/Paystack charged GHS 25\.00 but payment .* was started for GHS 99\.00/);
    expect(await db.journalEntry.count({ where: { businessId } })).toBe(0);
  });

  it("recovers an event whose job never reached Redis", async () => {
    const event = charge();
    const reference = event.data.reference as string;
    // Stored as the receiver would, but never queued: the enqueue was lost.
    await new PrismaPaystackEventStore(db).record({
      businessId,
      eventType: event.event,
      idempotencyKey: `charge.success:id:${String(event.data.id)}`,
      reference,
      rawBody: JSON.stringify(event),
      payload: event,
    });

    // Sweep from a minute ahead: at the event's own millisecond it is not yet "older than now".
    const now = () => new Date(Date.now() + 60_000);
    expect(await sweepWaitingEvents({ store, queue, graceMs: 0, now })).toBe(1);

    expect((await settled(reference)).status).toBe(PaystackEventStatus.PROCESSED);
    expect(await db.journalEntry.count({ where: { businessId } })).toBe(1);
  });
});
