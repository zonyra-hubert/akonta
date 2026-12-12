import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { PaystackConnectionError, createPaystackConnections } from "../paystack/connection-service.js";
import { InMemoryConnectionStore } from "../paystack/connection-store.js";
import { FakePaystack, TEST_SECRET_KEY } from "../testing/paystack.js";
import { chargeSuccessEvent, signedDelivery } from "../testing/webhooks.js";
import { InMemoryPaystackEventQueue } from "../posting/queue.js";
import { InMemoryPaystackEventStore } from "./event-store.js";
import {
  WebhookRejectedError,
  createReceivePaystackWebhook,
  type ReceivePaystackWebhook,
} from "./receive-paystack-webhook.js";

let events: InMemoryPaystackEventStore;
let queue: InMemoryPaystackEventQueue;
let receive: ReceivePaystackWebhook;

beforeEach(async () => {
  const paystack = new FakePaystack();
  paystack.validKeys.add(TEST_SECRET_KEY);
  const connections = createPaystackConnections({
    store: new InMemoryConnectionStore(),
    encryptionKey: randomBytes(32),
    createClient: paystack.createClient,
  });
  await connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });
  events = new InMemoryPaystackEventStore();
  queue = new InMemoryPaystackEventQueue();
  receive = createReceivePaystackWebhook({ connections, events, queue });
});

async function rejectionOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof WebhookRejectedError || error instanceof PaystackConnectionError) return error.code;
    throw error;
  }
  throw new Error("expected a rejection");
}

describe("receivePaystackWebhook", () => {
  it("stores a signed charge.success exactly as received", async () => {
    const delivery = signedDelivery(chargeSuccessEvent());
    const received = await receive({ businessId: "biz_1", ...delivery });

    expect(received).toEqual({ eventId: "evt_1", eventType: "charge.success", duplicate: false });
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]).toMatchObject({
      businessId: "biz_1",
      eventType: "charge.success",
      idempotencyKey: "charge.success:id:4099260516",
      reference: "akt-mj3k2c1x-9f2c4e7a1b3d5f60a8c2",
      rawBody: delivery.rawBody.toString("utf8"),
      status: "RECEIVED",
      deliveryCount: 1,
    });
    expect(events.rows[0]?.payload).toEqual(chargeSuccessEvent());
  });

  it("stores a retried delivery once and reports it as a duplicate", async () => {
    const delivery = signedDelivery(chargeSuccessEvent());
    await receive({ businessId: "biz_1", ...delivery });
    const retry = await receive({ businessId: "biz_1", ...delivery });

    expect(retry).toEqual({ eventId: "evt_1", eventType: "charge.success", duplicate: true });
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]?.deliveryCount).toBe(2);
  });

  it("queues each newly stored event for the posting job", async () => {
    const received = await receive({ businessId: "biz_1", ...signedDelivery(chargeSuccessEvent()) });
    expect(queue.eventIds).toEqual([received.eventId]);
  });

  it("queues a retry again while its first copy is still waiting", async () => {
    const delivery = signedDelivery(chargeSuccessEvent());
    await receive({ businessId: "biz_1", ...delivery });
    queue.eventIds.length = 0; // as if the first enqueue was lost

    await receive({ businessId: "biz_1", ...delivery });

    expect(queue.eventIds).toEqual(["evt_1"]);
  });

  it("does not queue a retry of an event that has already been handled", async () => {
    const delivery = signedDelivery(chargeSuccessEvent());
    await receive({ businessId: "biz_1", ...delivery });
    queue.eventIds.length = 0;
    events.rows[0] = { ...events.rows[0]!, status: "PROCESSED" };

    const retry = await receive({ businessId: "biz_1", ...delivery });

    expect(retry.duplicate).toBe(true);
    expect(queue.eventIds).toEqual([]);
  });

  it("fails the delivery when the event cannot be queued, keeping the stored row", async () => {
    queue.failWith = new Error("Redis is down");
    const delivery = signedDelivery(chargeSuccessEvent());

    await expect(receive({ businessId: "biz_1", ...delivery })).rejects.toThrow("Redis is down");
    expect(events.rows).toHaveLength(1);

    queue.failWith = undefined;
    const retry = await receive({ businessId: "biz_1", ...delivery });
    expect(retry.duplicate).toBe(true);
    expect(queue.eventIds).toEqual(["evt_1"]);
  });

  it("never queues a refused delivery", async () => {
    const forged = { ...signedDelivery(chargeSuccessEvent()), signature: "0".repeat(128) };
    await expect(receive({ businessId: "biz_1", ...forged })).rejects.toThrow();
    expect(queue.eventIds).toEqual([]);
  });

  it("treats a different transaction as a new event", async () => {
    await receive({ businessId: "biz_1", ...signedDelivery(chargeSuccessEvent()) });
    const other = await receive({
      businessId: "biz_1",
      ...signedDelivery(chargeSuccessEvent({ id: 4_099_260_517, reference: "akt-second-payment" })),
    });
    expect(other.duplicate).toBe(false);
    expect(events.rows).toHaveLength(2);
  });

  it("keeps top-level fields the schema does not model in the payload", async () => {
    const event = { ...chargeSuccessEvent(), sent_at: "2026-12-11T10:15:23.000Z" };
    await receive({ businessId: "biz_1", ...signedDelivery(event) });
    expect(events.rows[0]?.payload).toMatchObject({ sent_at: "2026-12-11T10:15:23.000Z" });
  });

  it("stores events without metadata or a reference", async () => {
    const event = { event: "transfer.success", data: { id: 77 } };
    await receive({ businessId: "biz_1", ...signedDelivery(event) });
    expect(events.rows[0]).toMatchObject({ idempotencyKey: "transfer.success:id:77", reference: null });
  });

  describe("rejections (nothing is stored)", () => {
    it("rejects a missing signature", async () => {
      const { rawBody } = signedDelivery(chargeSuccessEvent());
      expect(await rejectionOf(receive({ businessId: "biz_1", rawBody, signature: undefined }))).toBe(
        "SIGNATURE_INVALID",
      );
      expect(events.rows).toHaveLength(0);
    });

    it("rejects a body signed with another key", async () => {
      const delivery = signedDelivery(chargeSuccessEvent(), "sk_test_forged-key-000000000000000000000000");
      expect(await rejectionOf(receive({ businessId: "biz_1", ...delivery }))).toBe("SIGNATURE_INVALID");
      expect(events.rows).toHaveLength(0);
    });

    it("rejects a body altered after signing", async () => {
      const { signature } = signedDelivery(chargeSuccessEvent());
      const rawBody = Buffer.from(JSON.stringify(chargeSuccessEvent({ amount: 250_000 })));
      expect(await rejectionOf(receive({ businessId: "biz_1", rawBody, signature }))).toBe("SIGNATURE_INVALID");
      expect(events.rows).toHaveLength(0);
    });

    it("rejects a signed body that is not a Paystack event", async () => {
      const delivery = signedDelivery({ hello: "world" });
      expect(await rejectionOf(receive({ businessId: "biz_1", ...delivery }))).toBe("MALFORMED_EVENT");
      expect(events.rows).toHaveLength(0);
    });

    it("rejects a signed body that is not JSON", async () => {
      const delivery = signedDelivery("event=charge.success");
      expect(await rejectionOf(receive({ businessId: "biz_1", ...delivery }))).toBe("MALFORMED_EVENT");
    });

    it("rejects a signed body that is not UTF-8, since it could not be stored byte-for-byte", async () => {
      const rawBody = Buffer.concat([
        Buffer.from('{"event":"charge.success","data":{"note":"'),
        Buffer.from([0xff, 0xfe]),
        Buffer.from('"}}'),
      ]);
      expect(await rejectionOf(receive({ businessId: "biz_1", ...signedDelivery(rawBody) }))).toBe(
        "MALFORMED_EVENT",
      );
    });

    it("refuses an event whose payment was started for another business", async () => {
      const delivery = signedDelivery(chargeSuccessEvent({ metadata: { akonta_business_id: "biz_2" } }));
      expect(await rejectionOf(receive({ businessId: "biz_1", ...delivery }))).toBe("BUSINESS_MISMATCH");
      expect(events.rows).toHaveLength(0);
    });

    it("fails with NOT_CONNECTED for a business without Paystack keys", async () => {
      const delivery = signedDelivery(chargeSuccessEvent({ metadata: { akonta_business_id: "biz_2" } }));
      expect(await rejectionOf(receive({ businessId: "biz_2", ...delivery }))).toBe("NOT_CONNECTED");
      expect(events.rows).toHaveLength(0);
    });
  });
});
