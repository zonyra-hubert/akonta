import { PaymentStatus, PaystackEventStatus, type PrismaClient } from "@akonta/db";

/** Longest failure reason we keep; enough for a message, never a stack trace. */
export const MAX_FAILURE_REASON_LENGTH = 500;

/** A stored webhook event, as the posting job reads it. */
export interface EventForPosting {
  readonly id: string;
  readonly businessId: string;
  readonly eventType: string;
  readonly reference: string | null;
  readonly status: PaystackEventStatus;
  /** The parsed body, exactly as stored by the receiver. */
  readonly payload: unknown;
  readonly receivedAt: Date;
}

/** The fields of an existing payment the job checks a charge against. */
export interface PaymentForPosting {
  readonly id: string;
  readonly status: PaymentStatus;
  readonly amountPesewas: number;
  readonly currency: string;
  readonly journalEntryId: string | null;
}

/** Everything needed to mark a payment paid once its journal entry exists. */
export interface PaymentSettlement {
  readonly eventId: string;
  readonly businessId: string;
  readonly reference: string;
  readonly amountPesewas: number;
  readonly feesPesewas: number;
  readonly currency: string;
  readonly channel: string | null;
  /** Lower-cased. Only used when the payment did not start in Akonta. */
  readonly payerEmail: string | null;
  readonly paidAt: Date;
  readonly journalEntryId: string;
}

/** How an event can end without being posted. */
export type EventClosure =
  /** Not an event we act on (yet). */
  | { readonly status: typeof PaystackEventStatus.IGNORED }
  /** Cannot be booked as it stands; needs a person. */
  | { readonly status: typeof PaystackEventStatus.FAILED; readonly reason: string };

/**
 * Persistence for the job that turns stored Paystack events into ledger entries. A port, so the
 * job's rules are tested without Postgres. Posting the entry itself goes through the ledger.
 */
export interface PostingStore {
  findEvent(eventId: string): Promise<EventForPosting | null>;
  findPayment(businessId: string, reference: string): Promise<PaymentForPosting | null>;
  /**
   * In one transaction: records the payment as SUCCESS and linked to its journal entry
   * (creating it if the payment did not start in Akonta, e.g. a Paystack payment page), and
   * marks the event PROCESSED. Safe to repeat: a second call changes nothing that matters.
   */
  settlePayment(settlement: PaymentSettlement): Promise<{ readonly paymentId: string }>;
  /**
   * Moves a RECEIVED event to IGNORED or FAILED. Resolves false, changing nothing, when the
   * event is no longer RECEIVED (another run already finished it).
   */
  closeEvent(eventId: string, closure: EventClosure): Promise<boolean>;
  /**
   * Ids of events still RECEIVED that arrived before `receivedBefore`, oldest first: events whose
   * job was lost (Redis restarted, the enqueue timed out) and need queueing again.
   */
  listWaitingEventIds(receivedBefore: Date, limit: number): Promise<string[]>;
}

/** Trims a reason to fit the column and keep logs readable. */
export function clampReason(reason: string): string {
  const oneLine = reason.replace(/\s+/g, " ").trim() || "Unknown failure.";
  return oneLine.length <= MAX_FAILURE_REASON_LENGTH
    ? oneLine
    : `${oneLine.slice(0, MAX_FAILURE_REASON_LENGTH - 1)}…`;
}

const eventColumns = {
  id: true,
  businessId: true,
  eventType: true,
  reference: true,
  status: true,
  payload: true,
  receivedAt: true,
} as const;

const paymentColumns = {
  id: true,
  status: true,
  amountPesewas: true,
  currency: true,
  journalEntryId: true,
} as const;

export class PrismaPostingStore implements PostingStore {
  constructor(private readonly db: PrismaClient) {}

  findEvent(eventId: string): Promise<EventForPosting | null> {
    return this.db.paystackEvent.findUnique({ where: { id: eventId }, select: eventColumns });
  }

  findPayment(businessId: string, reference: string): Promise<PaymentForPosting | null> {
    return this.db.payment.findUnique({
      where: { businessId_reference: { businessId, reference } },
      select: paymentColumns,
    });
  }

  async settlePayment(settlement: PaymentSettlement): Promise<{ readonly paymentId: string }> {
    const { eventId, businessId, reference, payerEmail, ...paid } = settlement;
    const outcome = {
      status: PaymentStatus.SUCCESS,
      feesPesewas: paid.feesPesewas,
      channel: paid.channel,
      paidAt: paid.paidAt,
      journalEntryId: paid.journalEntryId,
    };
    return this.db.$transaction(async (tx) => {
      const payment = await tx.payment.upsert({
        where: { businessId_reference: { businessId, reference } },
        // Amount and currency were checked against the charge before posting; never rewrite them.
        update: outcome,
        create: {
          ...outcome,
          businessId,
          reference,
          amountPesewas: paid.amountPesewas,
          currency: paid.currency,
          payerEmail,
        },
        select: { id: true },
      });
      await tx.paystackEvent.updateMany({
        where: { id: eventId, status: PaystackEventStatus.RECEIVED },
        data: { status: PaystackEventStatus.PROCESSED, processedAt: new Date() },
      });
      return { paymentId: payment.id };
    });
  }

  async closeEvent(eventId: string, closure: EventClosure): Promise<boolean> {
    const { count } = await this.db.paystackEvent.updateMany({
      where: { id: eventId, status: PaystackEventStatus.RECEIVED },
      data: {
        status: closure.status,
        processedAt: new Date(),
        failureReason: closure.status === PaystackEventStatus.FAILED ? clampReason(closure.reason) : null,
      },
    });
    return count === 1;
  }

  async listWaitingEventIds(receivedBefore: Date, limit: number): Promise<string[]> {
    // Served by the (status, received_at) index.
    const rows = await this.db.paystackEvent.findMany({
      where: { status: PaystackEventStatus.RECEIVED, receivedAt: { lt: receivedBefore } },
      orderBy: { receivedAt: "asc" },
      take: limit,
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }
}

type InMemoryEvent = EventForPosting & { processedAt: Date | null; failureReason: string | null };
type InMemoryPayment = PaymentForPosting & {
  businessId: string;
  reference: string;
  feesPesewas: number;
  channel: string | null;
  payerEmail: string | null;
  paidAt: Date | null;
};

/** Array-backed store for unit tests, with the same once-only transitions. */
export class InMemoryPostingStore implements PostingStore {
  readonly events: InMemoryEvent[] = [];
  readonly payments: InMemoryPayment[] = [];

  /** Seeds a RECEIVED event, as the webhook receiver would have stored it. */
  addEvent(event: Omit<EventForPosting, "status" | "receivedAt"> & Partial<EventForPosting>): InMemoryEvent {
    const row: InMemoryEvent = {
      status: PaystackEventStatus.RECEIVED,
      receivedAt: new Date(),
      processedAt: null,
      failureReason: null,
      ...event,
    };
    this.events.push(row);
    return row;
  }

  /** Seeds a payment, e.g. one initialised through Akonta and still PENDING. */
  addPayment(
    payment: Pick<InMemoryPayment, "businessId" | "reference" | "amountPesewas"> & Partial<InMemoryPayment>,
  ): InMemoryPayment {
    const row: InMemoryPayment = {
      id: `pay_${this.payments.length + 1}`,
      status: PaymentStatus.PENDING,
      currency: "GHS",
      journalEntryId: null,
      feesPesewas: 0,
      channel: null,
      payerEmail: null,
      paidAt: null,
      ...payment,
    };
    this.payments.push(row);
    return row;
  }

  async findEvent(eventId: string): Promise<EventForPosting | null> {
    return this.events.find((event) => event.id === eventId) ?? null;
  }

  async findPayment(businessId: string, reference: string): Promise<PaymentForPosting | null> {
    return this.paymentAt(businessId, reference) ?? null;
  }

  async settlePayment(settlement: PaymentSettlement): Promise<{ readonly paymentId: string }> {
    const { eventId, businessId, reference, payerEmail, ...paid } = settlement;
    const outcome = {
      status: PaymentStatus.SUCCESS,
      feesPesewas: paid.feesPesewas,
      channel: paid.channel,
      paidAt: paid.paidAt,
      journalEntryId: paid.journalEntryId,
    };
    const existing = this.paymentAt(businessId, reference);
    const payment = existing
      ? Object.assign(existing, outcome)
      : this.addPayment({ businessId, reference, amountPesewas: paid.amountPesewas, currency: paid.currency, payerEmail, ...outcome });

    const event = this.events.find((row) => row.id === eventId);
    if (event?.status === PaystackEventStatus.RECEIVED) {
      Object.assign(event, { status: PaystackEventStatus.PROCESSED, processedAt: new Date() });
    }
    return { paymentId: payment.id };
  }

  async closeEvent(eventId: string, closure: EventClosure): Promise<boolean> {
    const event = this.events.find((row) => row.id === eventId);
    if (event?.status !== PaystackEventStatus.RECEIVED) return false;
    Object.assign(event, {
      status: closure.status,
      processedAt: new Date(),
      failureReason: closure.status === PaystackEventStatus.FAILED ? clampReason(closure.reason) : null,
    });
    return true;
  }

  async listWaitingEventIds(receivedBefore: Date, limit: number): Promise<string[]> {
    return this.events
      .filter((event) => event.status === PaystackEventStatus.RECEIVED && event.receivedAt < receivedBefore)
      .sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime())
      .slice(0, limit)
      .map((event) => event.id);
  }

  private paymentAt(businessId: string, reference: string): InMemoryPayment | undefined {
    return this.payments.find((row) => row.businessId === businessId && row.reference === reference);
  }
}
