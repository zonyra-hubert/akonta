/**
 * Runs the Prisma-backed webhook event store against real PostgreSQL, covering what the
 * in-memory fake cannot: the unique index under concurrent retries and the CHECK constraints.
 *
 * Skipped unless TEST_DATABASE_URL is set (see src/testing/database.ts).
 */
import { PaystackEventStatus, createPrismaClient, type PrismaClient } from "@akonta/db";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { claimTestDatabase } from "../testing/database.js";
import { chargeSuccessEvent } from "../testing/webhooks.js";
import { PrismaPaystackEventStore, type NewPaystackEvent } from "./event-store.js";

const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("PrismaPaystackEventStore (PostgreSQL)", () => {
  let lock: pg.Client | undefined;
  let db: PrismaClient;
  let store: PrismaPaystackEventStore;
  let businessId: string;

  beforeAll(async () => {
    lock = await claimTestDatabase(databaseUrl!);
    db = createPrismaClient(databaseUrl);
    store = new PrismaPaystackEventStore(db);
  }, 60_000);

  afterAll(async () => {
    await db?.$disconnect();
    await lock?.end();
  });

  beforeEach(async () => {
    await db.paystackEvent.deleteMany();
    await db.business.deleteMany();
    ({ id: businessId } = await db.business.create({ data: { name: "Ama's Kitchen" } }));
  });

  const eventFor = (id: string, key = "charge.success:id:4099260516"): NewPaystackEvent => {
    const payload = chargeSuccessEvent({ metadata: { akonta_business_id: id } });
    return {
      businessId: id,
      eventType: "charge.success",
      idempotencyKey: key,
      reference: payload.data.reference,
      rawBody: JSON.stringify(payload),
      payload,
    };
  };

  it("stores the first delivery as RECEIVED with the body intact", async () => {
    const event = eventFor(businessId);
    const { event: stored, duplicate } = await store.record(event);

    expect(duplicate).toBe(false);
    expect(stored).toMatchObject({ businessId, status: PaystackEventStatus.RECEIVED, deliveryCount: 1 });
    const row = await db.paystackEvent.findUniqueOrThrow({ where: { id: stored.id } });
    expect(row.rawBody).toBe(event.rawBody);
    expect(row.payload).toEqual(event.payload);
    expect(row.processedAt).toBeNull();
  });

  it("keeps the first copy and counts a retry", async () => {
    const first = await store.record(eventFor(businessId));
    const retry = await store.record(eventFor(businessId));

    expect(retry.duplicate).toBe(true);
    expect(retry.event.id).toBe(first.event.id);
    expect(retry.event.deliveryCount).toBe(2);
    const row = await db.paystackEvent.findUniqueOrThrow({ where: { id: first.event.id } });
    expect(row.lastDeliveredAt.getTime()).toBeGreaterThanOrEqual(row.receivedAt.getTime());
  });

  it("stores one row when deliveries of the same event race", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => store.record(eventFor(businessId))));

    expect(results.filter((result) => !result.duplicate)).toHaveLength(1);
    expect(new Set(results.map((result) => result.event.id)).size).toBe(1);
    expect(await db.paystackEvent.count()).toBe(1);
    const row = await db.paystackEvent.findFirstOrThrow();
    expect(row.deliveryCount).toBe(8);
  });

  it("scopes idempotency keys to a business", async () => {
    const { id: otherBusiness } = await db.business.create({ data: { name: "Kofi's Shop" } });
    await store.record(eventFor(businessId));
    const other = await store.record(eventFor(otherBusiness));

    expect(other.duplicate).toBe(false);
    expect(await db.paystackEvent.count()).toBe(2);
  });

  it("rejects an event for a business that does not exist", async () => {
    await expect(store.record(eventFor("biz_missing"))).rejects.toThrow();
  });

  it("refuses an empty body", async () => {
    await expect(store.record({ ...eventFor(businessId), rawBody: "" })).rejects.toThrow(
      /paystack_events_raw_body_present/,
    );
  });

  it("requires processed_at exactly when an event has been handled", async () => {
    const { event } = await store.record(eventFor(businessId));
    await expect(
      db.paystackEvent.update({ where: { id: event.id }, data: { status: PaystackEventStatus.PROCESSED } }),
    ).rejects.toThrow(/paystack_events_processed_at_matches_status/);
    await expect(
      db.paystackEvent.update({
        where: { id: event.id },
        data: { status: PaystackEventStatus.PROCESSED, processedAt: new Date() },
      }),
    ).resolves.toMatchObject({ status: PaystackEventStatus.PROCESSED });
  });

  it("keeps a business with stored events from being deleted", async () => {
    await store.record(eventFor(businessId));
    await expect(db.business.delete({ where: { id: businessId } })).rejects.toThrow();
  });
});
