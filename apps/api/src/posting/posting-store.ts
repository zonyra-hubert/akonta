import { InvoiceStatus, PaymentStatus, PaystackEventStatus, type Invoice, type Prisma, type PrismaClient } from "@akonta/db";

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
   * (creating it if the payment did not start in Akonta, e.g. a Paystack payment page), counts
   * it towards its invoice if it has one, marking that PAID once covered, and marks the event
   * PROCESSED. Safe to repeat: the invoice is only credited the first time a payment settles.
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

/**
 * Counts a settled payment towards its invoice, and closes the invoice once it is covered.
 *
 * The increment happens in the database and locks the row, so two payments landing together both
 * count. Only an OPEN invoice becomes PAID: money for a VOID one is still recorded against it,
 * but does not bring it back.
 */
async function creditInvoice(
  tx: Prisma.TransactionClient,
  invoiceId: string,
  amountPesewas: number,
  paidAt: Date,
): Promise<void> {
  const invoice = await tx.invoice.update({
    where: { id: invoiceId },
    data: { amountPaidPesewas: { increment: amountPesewas } },
    select: { status: true, amountPesewas: true, amountPaidPesewas: true },
  });
  if (!isNowPaid(invoice)) return;
  await tx.invoice.update({ where: { id: invoiceId }, data: { status: InvoiceStatus.PAID, paidAt } });
}

function isNowPaid(invoice: Pick<Invoice, "status" | "amountPesewas" | "amountPaidPesewas">): boolean {
  return invoice.status === InvoiceStatus.OPEN && invoice.amountPaidPesewas >= invoice.amountPesewas;
}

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
      // Only one caller can move a payment to SUCCESS: a concurrent run waits on the row here,
      // then matches nothing. Whoever does it is the one who credits the invoice.
      const { count: newlySettled } = await tx.payment.updateMany({
        where: { businessId, reference, status: { not: PaymentStatus.SUCCESS } },
        data: outcome,
      });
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
        select: { id: true, invoiceId: true, amountPesewas: true },
      });
      if (newlySettled > 0 && payment.invoiceId) {
        await creditInvoice(tx, payment.invoiceId, payment.amountPesewas, paid.paidAt);
      }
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
  invoiceId: string | null;
  feesPesewas: number;
  channel: string | null;
  payerEmail: string | null;
  paidAt: Date | null;
};
interface InMemoryInvoice {
  id: string;
  status: InvoiceStatus;
  amountPesewas: number;
  amountPaidPesewas: number;
  paidAt: Date | null;
}

/** Array-backed store for unit tests, with the same once-only transitions. */
export class InMemoryPostingStore implements PostingStore {
  readonly events: InMemoryEvent[] = [];
  readonly payments: InMemoryPayment[] = [];
  readonly invoices: InMemoryInvoice[] = [];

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
      invoiceId: null,
      feesPesewas: 0,
      channel: null,
      payerEmail: null,
      paidAt: null,
      ...payment,
    };
    this.payments.push(row);
    return row;
  }

  /** Seeds an invoice a payment can point at with `invoiceId`; OPEN and unpaid by default. */
  addInvoice(invoice: Pick<InMemoryInvoice, "id" | "amountPesewas"> & Partial<InMemoryInvoice>): InMemoryInvoice {
    const row: InMemoryInvoice = { status: InvoiceStatus.OPEN, amountPaidPesewas: 0, paidAt: null, ...invoice };
    this.invoices.push(row);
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
    const newlySettled = existing?.status !== PaymentStatus.SUCCESS;
    const payment = existing
      ? Object.assign(existing, outcome)
      : this.addPayment({ businessId, reference, amountPesewas: paid.amountPesewas, currency: paid.currency, payerEmail, ...outcome });

    const invoice = this.invoices.find((row) => row.id === payment.invoiceId);
    if (newlySettled && invoice) {
      invoice.amountPaidPesewas += payment.amountPesewas;
      if (isNowPaid(invoice)) Object.assign(invoice, { status: InvoiceStatus.PAID, paidAt: paid.paidAt });
    }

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
