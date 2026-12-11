import { PaystackEventStatus, Prisma, type PrismaClient } from "@akonta/db";

const UNIQUE_VIOLATION = "P2002";

/** A verified delivery, ready to store. */
export interface NewPaystackEvent {
  readonly businessId: string;
  readonly eventType: string;
  /** From webhookIdempotencyKey: the same for every retry of this event. */
  readonly idempotencyKey: string;
  readonly reference: string | null;
  /** The body exactly as Paystack signed it. */
  readonly rawBody: string;
  /** The same body, parsed. */
  readonly payload: Prisma.InputJsonValue;
}

export interface StoredPaystackEvent {
  readonly id: string;
  readonly businessId: string;
  readonly eventType: string;
  readonly idempotencyKey: string;
  readonly reference: string | null;
  readonly status: PaystackEventStatus;
  readonly deliveryCount: number;
  readonly receivedAt: Date;
}

export interface RecordedEvent {
  readonly event: StoredPaystackEvent;
  /** True when this event was stored by an earlier delivery and this one is a retry. */
  readonly duplicate: boolean;
}

/** Persistence for webhook events. A port, so the receiver can be tested without Postgres. */
export interface PaystackEventStore {
  /**
   * Stores the event once. A later delivery with the same business and idempotency key
   * stores nothing new: it bumps the delivery count and reports `duplicate: true`. Safe
   * under concurrency, because the unique index, not a read-then-write, decides who wins.
   */
  record(event: NewPaystackEvent): Promise<RecordedEvent>;
}

const columns = {
  id: true,
  businessId: true,
  eventType: true,
  idempotencyKey: true,
  reference: true,
  status: true,
  deliveryCount: true,
  receivedAt: true,
} as const;

export class PrismaPaystackEventStore implements PaystackEventStore {
  constructor(private readonly db: PrismaClient) {}

  async record(event: NewPaystackEvent): Promise<RecordedEvent> {
    try {
      const created = await this.db.paystackEvent.create({ data: event, select: columns });
      return { event: created, duplicate: false };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
    // A delivery of this event is already stored (possibly by a request racing this one).
    // Keep the first copy and only note that Paystack sent it again.
    const existing = await this.db.paystackEvent.update({
      where: {
        businessId_idempotencyKey: { businessId: event.businessId, idempotencyKey: event.idempotencyKey },
      },
      data: { deliveryCount: { increment: 1 }, lastDeliveredAt: new Date() },
      select: columns,
    });
    return { event: existing, duplicate: true };
  }
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === UNIQUE_VIOLATION;
}

/** Array-backed store for unit tests, with the same once-per-key behaviour. */
export class InMemoryPaystackEventStore implements PaystackEventStore {
  readonly rows: (StoredPaystackEvent & { rawBody: string; payload: Prisma.InputJsonValue })[] = [];

  async record(event: NewPaystackEvent): Promise<RecordedEvent> {
    const index = this.rows.findIndex(
      (row) => row.businessId === event.businessId && row.idempotencyKey === event.idempotencyKey,
    );
    const existing = this.rows[index];
    if (existing) {
      const bumped = { ...existing, deliveryCount: existing.deliveryCount + 1 };
      this.rows[index] = bumped;
      return { event: bumped, duplicate: true };
    }
    const row = {
      ...event,
      id: `evt_${this.rows.length + 1}`,
      status: PaystackEventStatus.RECEIVED,
      deliveryCount: 1,
      receivedAt: new Date(),
    };
    this.rows.push(row);
    return { event: row, duplicate: false };
  }
}
