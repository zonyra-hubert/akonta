/**
 * Runs the Prisma posting store, and the processor on top of it, against real PostgreSQL:
 * the settle transaction, the RECEIVED-only transitions, the failure_reason CHECK and
 * concurrent runs for one event.
 *
 * Skipped unless TEST_DATABASE_URL is set (see src/testing/database.ts).
 */
import {
  EntrySide,
  PaymentStatus,
  PaystackEventStatus,
  type Prisma,
  createPrismaClient,
  defaultAccountsFor,
  type PrismaClient,
} from "@akonta/db";
import { PrismaLedgerRepository, createLedgerService } from "@akonta/ledger";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { claimTestDatabase } from "../testing/database.js";
import { chargeSuccessEvent } from "../testing/webhooks.js";
import { PrismaPaystackEventStore } from "../webhooks/event-store.js";
import { createProcessPaystackEvent, type ProcessPaystackEvent } from "./process-paystack-event.js";
import { PrismaPostingStore } from "./posting-store.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const REFERENCE = "akt-mj3k2c1x-9f2c4e7a1b3d5f60a8c2";

describe.skipIf(!databaseUrl)("PrismaPostingStore (PostgreSQL)", () => {
  let lock: pg.Client | undefined;
  let db: PrismaClient;
  let store: PrismaPostingStore;
  let processEvent: ProcessPaystackEvent;
  let businessId: string;

  beforeAll(async () => {
    lock = await claimTestDatabase(databaseUrl!);
    db = createPrismaClient(databaseUrl);
    store = new PrismaPostingStore(db);
    processEvent = createProcessPaystackEvent({
      store,
      ledger: createLedgerService(new PrismaLedgerRepository(db)),
    });
  }, 60_000);

  afterAll(async () => {
    await db?.$disconnect();
    await lock?.end();
  });

  beforeEach(async () => {
    await db.payment.deleteMany();
    await db.journalEntry.deleteMany();
    await db.paystackEvent.deleteMany();
    await db.account.deleteMany();
    await db.business.deleteMany();
    ({ id: businessId } = await db.business.create({ data: { name: "Ama's Kitchen" } }));
    await db.account.createMany({ data: defaultAccountsFor(businessId) });
  });

  async function storeEvent(payload: { event: string; data: Record<string, unknown> } = chargeSuccessEvent()) {
    const { event } = await new PrismaPaystackEventStore(db).record({
      businessId,
      eventType: payload.event,
      idempotencyKey: `${payload.event}:ref:${String(payload.data.reference)}`,
      reference: (payload.data.reference as string | undefined) ?? null,
      rawBody: JSON.stringify(payload),
      payload: payload as Prisma.InputJsonValue,
    });
    return event.id;
  }

  const startPayment = (amountPesewas = 2_500) =>
    db.payment.create({
      data: { businessId, reference: REFERENCE, amountPesewas, payerEmail: "ama@example.com" },
    });

  it("reads a stored event with its payload", async () => {
    const eventId = await storeEvent();
    const event = await store.findEvent(eventId);

    expect(event).toMatchObject({ id: eventId, businessId, status: PaystackEventStatus.RECEIVED, reference: REFERENCE });
    expect(event?.payload).toEqual(chargeSuccessEvent());
    expect(await store.findEvent("evt_missing")).toBeNull();
  });

  it("books a charge end to end: entry, lines, payment and event", async () => {
    const payment = await startPayment();
    const eventId = await storeEvent();

    const outcome = await processEvent(eventId);

    expect(outcome).toMatchObject({ kind: "posted", paymentId: payment.id, entryCreated: true });
    const entry = await db.journalEntry.findFirstOrThrow({
      include: { lines: { include: { account: true }, orderBy: { amountPesewas: "desc" } } },
    });
    expect(entry.lines.map((line) => [line.account.code, line.side, line.amountPesewas])).toEqual([
      ["4000", EntrySide.CREDIT, 2_500],
      ["1010", EntrySide.DEBIT, 2_451],
      ["6100", EntrySide.DEBIT, 49],
    ]);
    expect(await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({
      status: PaymentStatus.SUCCESS,
      feesPesewas: 49,
      channel: "mobile_money",
      journalEntryId: entry.id,
      amountPesewas: 2_500,
      payerEmail: "ama@example.com",
    });
    const event = await db.paystackEvent.findUniqueOrThrow({ where: { id: eventId } });
    expect(event).toMatchObject({ status: PaystackEventStatus.PROCESSED, failureReason: null });
    expect(event.processedAt).toBeInstanceOf(Date);
  });

  it("creates the payment when the charge did not start in Akonta", async () => {
    await processEvent(await storeEvent());

    expect(await db.payment.findFirstOrThrow()).toMatchObject({
      reference: REFERENCE,
      amountPesewas: 2_500,
      currency: "GHS",
      payerEmail: "ama@example.com",
      status: PaymentStatus.SUCCESS,
    });
  });

  it("posts one entry when several runs for the same event race", async () => {
    await startPayment();
    const eventId = await storeEvent();

    const outcomes = await Promise.all(Array.from({ length: 6 }, () => processEvent(eventId)));

    expect(outcomes.filter((outcome) => outcome.kind === "posted").length).toBeGreaterThanOrEqual(1);
    expect(outcomes.every((outcome) => outcome.kind === "posted" || outcome.kind === "skipped")).toBe(true);
    expect(await db.journalEntry.count()).toBe(1);
    expect(await db.journalLine.count()).toBe(3);
    expect((await db.paystackEvent.findUniqueOrThrow({ where: { id: eventId } })).status).toBe(
      PaystackEventStatus.PROCESSED,
    );
  });

  it("rolls the payment back when the event cannot be settled with it", async () => {
    const payment = await startPayment();
    const eventId = await storeEvent();

    await expect(
      store.settlePayment({
        eventId,
        businessId,
        reference: REFERENCE,
        amountPesewas: 2_500,
        feesPesewas: 49,
        currency: "GHS",
        channel: "card",
        payerEmail: null,
        paidAt: new Date(),
        journalEntryId: "je_does_not_exist",
      }),
    ).rejects.toThrow();

    expect((await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe(PaymentStatus.PENDING);
    expect((await db.paystackEvent.findUniqueOrThrow({ where: { id: eventId } })).status).toBe(
      PaystackEventStatus.RECEIVED,
    );
  });

  it("records why an event failed, and closes it only once", async () => {
    const eventId = await storeEvent();

    expect(await store.closeEvent(eventId, { status: PaystackEventStatus.FAILED, reason: "Amount mismatch." })).toBe(true);
    expect(await store.closeEvent(eventId, { status: PaystackEventStatus.IGNORED })).toBe(false);

    expect(await db.paystackEvent.findUniqueOrThrow({ where: { id: eventId } })).toMatchObject({
      status: PaystackEventStatus.FAILED,
      failureReason: "Amount mismatch.",
    });
  });

  it("marks other event types IGNORED with no reason", async () => {
    const eventId = await storeEvent({ event: "transfer.success", data: { reference: "trf_1" } });

    expect(await processEvent(eventId)).toMatchObject({ kind: "ignored" });
    expect(await db.paystackEvent.findUniqueOrThrow({ where: { id: eventId } })).toMatchObject({
      status: PaystackEventStatus.IGNORED,
      failureReason: null,
    });
  });

  it("keeps a failure reason off events that did not fail", async () => {
    const eventId = await storeEvent();
    await expect(db.paystackEvent.update({ where: { id: eventId }, data: { failureReason: "oops" } })).rejects.toThrow(
      /paystack_events_failure_reason_only_when_failed/,
    );
  });

  it("fails a charge for the wrong amount and leaves the payment pending", async () => {
    const payment = await startPayment(9_900);
    const eventId = await storeEvent();

    expect(await processEvent(eventId)).toMatchObject({ kind: "failed" });
    expect(await db.journalEntry.count()).toBe(0);
    expect((await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe(PaymentStatus.PENDING);
  });
});
