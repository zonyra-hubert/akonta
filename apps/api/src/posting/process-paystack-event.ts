import { PaymentStatus, PaystackEventStatus } from "@akonta/db";
import { formatGhs, isLedgerError, type LedgerService } from "@akonta/ledger";
import { CHARGE_SUCCESS_EVENT, parseChargeSuccess, type PaystackCharge } from "@akonta/paystack";
import { InvalidFeeError, paymentJournalEntry } from "./payment-entry.js";
import type { EventForPosting, PaymentForPosting, PostingStore } from "./posting-store.js";

/** The only currency a business can hold for now. */
const SUPPORTED_CURRENCY = "GHS";

/** What happened to one event. Every outcome but "skipped" means the event row was updated. */
export type ProcessOutcome =
  /** Booked: the payment is SUCCESS and linked to its journal entry. */
  | {
      readonly kind: "posted";
      readonly paymentId: string;
      readonly journalEntryId: string;
      /** False when the entry already existed (a re-run after a crash between steps). */
      readonly entryCreated: boolean;
    }
  /** Not an event Akonta acts on; marked IGNORED. */
  | { readonly kind: "ignored"; readonly reason: string }
  /** Can never be booked as it stands; marked FAILED with the reason, for a person to look at. */
  | { readonly kind: "failed"; readonly reason: string }
  /** Nothing to do: the event is gone or another run already finished it. */
  | { readonly kind: "skipped"; readonly reason: string };

export type ProcessPaystackEvent = (eventId: string) => Promise<ProcessOutcome>;

export interface ProcessPaystackEventOptions {
  readonly store: PostingStore;
  readonly ledger: LedgerService;
}

/**
 * Turns one stored webhook event into ledger bookings. The background job calls this with an
 * event id; nothing here knows about queues.
 *
 * Every step is idempotent, so the whole thing is safe to run again at any point, which is
 * what a job queue does after a crash or timeout:
 *
 * 1. Post the journal entry under the payment's idempotency key. A re-run gets the same entry
 *    back instead of a second one.
 * 2. Mark the payment SUCCESS, link the entry, credit the payment's invoice (if it has one) and
 *    mark the event PROCESSED, in one transaction.
 *    If the process dies between 1 and 2, the next run replays 1 and finishes 2.
 *
 * Failures come in two kinds. Problems with the event itself (bad amounts, a charge that does
 * not match the payment we started, a currency we do not book) will fail the same way on every
 * retry, so they are recorded as FAILED straight away and the call resolves. Anything else
 * (the database is down, a timeout) is thrown, so the queue retries it with backoff.
 */
export function createProcessPaystackEvent({ store, ledger }: ProcessPaystackEventOptions): ProcessPaystackEvent {
  return async (eventId) => {
    const event = await store.findEvent(eventId);
    if (!event) return { kind: "skipped", reason: "No stored event has this id." };
    if (event.status !== PaystackEventStatus.RECEIVED) {
      return { kind: "skipped", reason: `The event is already ${event.status}.` };
    }

    if (event.eventType !== CHARGE_SUCCESS_EVENT) {
      await store.closeEvent(event.id, { status: PaystackEventStatus.IGNORED });
      return { kind: "ignored", reason: `${event.eventType} events are not booked.` };
    }

    const fail = async (reason: string): Promise<ProcessOutcome> => {
      await store.closeEvent(event.id, { status: PaystackEventStatus.FAILED, reason });
      return { kind: "failed", reason };
    };

    const parsed = parseChargeSuccess(event.payload);
    if (!parsed.ok) return fail(parsed.reason);
    const { charge } = parsed;

    const payment = await store.findPayment(event.businessId, charge.reference);
    const problem = chargeProblem(event, charge, payment);
    if (problem) return fail(problem);

    // Fixed per event, so a re-run produces the identical entry and the ledger replays it.
    const occurredAt = charge.paidAt ?? event.receivedAt;
    let entryInput;
    try {
      entryInput = paymentJournalEntry({
        businessId: event.businessId,
        reference: charge.reference,
        amountPesewas: charge.amountPesewas,
        feesPesewas: charge.feesPesewas,
        occurredAt,
        channel: charge.channel,
      });
    } catch (error) {
      if (error instanceof InvalidFeeError) return fail(error.message);
      throw error;
    }

    let posted;
    try {
      posted = await ledger.postEntry(entryInput);
    } catch (error) {
      // The ledger refuses for reasons a retry cannot fix (e.g. the business has no chart of
      // accounts, or the reference was booked differently before). Everything else is retried.
      if (isLedgerError(error)) return fail(`The ledger refused the entry: ${error.message}`);
      throw error;
    }

    if (payment?.journalEntryId && payment.journalEntryId !== posted.entry.id) {
      return fail(`Payment ${payment.id} is already linked to journal entry ${payment.journalEntryId}.`);
    }

    const { paymentId } = await store.settlePayment({
      eventId: event.id,
      businessId: event.businessId,
      reference: charge.reference,
      amountPesewas: charge.amountPesewas,
      feesPesewas: charge.feesPesewas,
      currency: charge.currency,
      channel: charge.channel,
      payerEmail: charge.customerEmail,
      paidAt: occurredAt,
      journalEntryId: posted.entry.id,
    });

    return { kind: "posted", paymentId, journalEntryId: posted.entry.id, entryCreated: posted.created };
  };
}

/**
 * Why a charge must not be booked, or null when it can be. A charge is checked against the
 * payment we started for its reference, if any: Paystack confirming a different amount than we
 * asked for means something is wrong, and booking it would put a wrong number in the books.
 */
function chargeProblem(
  event: EventForPosting,
  charge: PaystackCharge,
  payment: PaymentForPosting | null,
): string | null {
  if (event.reference !== null && event.reference !== charge.reference) {
    return `The event was stored for reference ${event.reference} but the charge is for ${charge.reference}.`;
  }
  if (charge.currency !== SUPPORTED_CURRENCY) {
    return `Only ${SUPPORTED_CURRENCY} is booked; this charge is in ${charge.currency}.`;
  }
  if (!payment) return null;
  if (payment.currency !== charge.currency) {
    return `Payment ${payment.id} is in ${payment.currency} but Paystack charged in ${charge.currency}.`;
  }
  if (payment.amountPesewas !== charge.amountPesewas) {
    return (
      `Paystack charged ${formatGhs(charge.amountPesewas)} but payment ${payment.id} ` +
      `was started for ${formatGhs(payment.amountPesewas)}.`
    );
  }
  if (payment.status === PaymentStatus.REVERSED) {
    return `Payment ${payment.id} was reversed before this charge was booked.`;
  }
  return null;
}
