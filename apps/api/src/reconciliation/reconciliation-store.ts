import {
  EntrySide,
  JournalSource,
  ReconciliationRunStatus,
  SYSTEM_ACCOUNT_CODES,
  type PrismaClient,
} from "@akonta/db";
import { clampReason } from "../posting/posting-store.js";
import { paymentIdempotencyKey } from "../posting/payment-entry.js";
import type { BookedPayment, ReconciliationFinding } from "./compare.js";

/** The half-open stretch of time a run covers: settlements dated in [start, end). */
export interface ReconciliationPeriod {
  readonly start: Date;
  readonly end: Date;
}

/** An issue as stored and shown to the owner. */
export interface StoredIssue extends ReconciliationFinding {
  readonly id: string;
}

/** A run with everything it flagged. */
export interface StoredRun {
  readonly id: string;
  readonly businessId: string;
  readonly status: ReconciliationRunStatus;
  readonly periodStart: Date;
  readonly periodEnd: Date;
  readonly settlementsChecked: number;
  readonly transactionsChecked: number;
  readonly issueCount: number;
  readonly startedAt: Date;
  readonly finishedAt: Date | null;
  readonly failureReason: string | null;
  readonly issues: readonly StoredIssue[];
}

export interface RunOutcome {
  readonly settlementsChecked: number;
  readonly transactionsChecked: number;
  readonly findings: readonly ReconciliationFinding[];
}

/** A journal line, reduced to what a booking is read from. */
export interface BookingLine {
  readonly accountCode: string;
  readonly side: EntrySide;
  readonly amountPesewas: number;
}

/**
 * Persistence for reconciliation. A port, so the service's rules are tested without Postgres.
 * Bookings are read from the journal, never from the payments table.
 */
export interface ReconciliationStore {
  /** Businesses with Paystack connected: the ones a scheduled run covers. */
  listConnectedBusinessIds(): Promise<string[]>;
  /** The ledger's booking for each reference that has one; references without one are absent. */
  findBookings(businessId: string, references: readonly string[]): Promise<Map<string, BookedPayment>>;
  /** Every Paystack payment booked with an occurredAt in [from, before). */
  listBookingsBetween(businessId: string, from: Date, before: Date): Promise<BookedPayment[]>;
  /** Records a RUNNING run and returns its id. */
  startRun(businessId: string, period: ReconciliationPeriod, startedAt: Date): Promise<string>;
  /** In one transaction: stores the findings and marks the run COMPLETED with its counts. */
  completeRun(runId: string, outcome: RunOutcome, finishedAt: Date): Promise<void>;
  /** Marks a RUNNING run FAILED with a reason. */
  failRun(runId: string, reason: string, finishedAt: Date): Promise<void>;
  /** The business's most recently started run, with its issues, or null if it has none. */
  latestRun(businessId: string): Promise<StoredRun | null>;
}

const PAYMENT_KEY_PREFIX = paymentIdempotencyKey("");
/** Most references per IN (...) list, so a big settlement stays a few small queries. */
const REFERENCE_CHUNK = 500;

/** The reference a payment's journal entry was booked under, or null for any other entry. */
export function referenceFromKey(idempotencyKey: string | null): string | null {
  if (!idempotencyKey?.startsWith(PAYMENT_KEY_PREFIX)) return null;
  return idempotencyKey.slice(PAYMENT_KEY_PREFIX.length) || null;
}

/**
 * Reads a payment's booking from its journal lines: the gross is what was credited to sales
 * revenue, the fee what was debited to payment processing fees. Lines on other accounts (the
 * Paystack balance, which is just the difference) do not change either figure.
 */
export function bookingFromLines(reference: string, occurredAt: Date, lines: readonly BookingLine[]): BookedPayment {
  let grossPesewas = 0;
  let feesPesewas = 0;
  for (const line of lines) {
    const signed = line.side === EntrySide.CREDIT ? line.amountPesewas : -line.amountPesewas;
    if (line.accountCode === SYSTEM_ACCOUNT_CODES.SALES_REVENUE) grossPesewas += signed;
    else if (line.accountCode === SYSTEM_ACCOUNT_CODES.PAYMENT_FEES) feesPesewas -= signed;
  }
  return { reference, grossPesewas, feesPesewas, occurredAt };
}

const entryColumns = {
  idempotencyKey: true,
  occurredAt: true,
  lines: { select: { side: true, amountPesewas: true, account: { select: { code: true } } } },
} as const;

interface EntryRow {
  readonly idempotencyKey: string | null;
  readonly occurredAt: Date;
  readonly lines: readonly { side: EntrySide; amountPesewas: number; account: { code: string } }[];
}

function toBooking(entry: EntryRow): BookedPayment | null {
  const reference = referenceFromKey(entry.idempotencyKey);
  if (!reference) return null;
  const lines = entry.lines.map((l) => ({ accountCode: l.account.code, side: l.side, amountPesewas: l.amountPesewas }));
  return bookingFromLines(reference, entry.occurredAt, lines);
}

const runColumns = {
  id: true,
  businessId: true,
  status: true,
  periodStart: true,
  periodEnd: true,
  settlementsChecked: true,
  transactionsChecked: true,
  issueCount: true,
  startedAt: true,
  finishedAt: true,
  failureReason: true,
  issues: {
    select: {
      id: true,
      kind: true,
      reference: true,
      settlementId: true,
      ledgerPesewas: true,
      paystackPesewas: true,
      detail: true,
    },
    orderBy: { id: "asc" },
  },
} as const;

export class PrismaReconciliationStore implements ReconciliationStore {
  constructor(private readonly db: PrismaClient) {}

  async listConnectedBusinessIds(): Promise<string[]> {
    const rows = await this.db.paystackConnection.findMany({ select: { businessId: true }, orderBy: { businessId: "asc" } });
    return rows.map((row) => row.businessId);
  }

  async findBookings(businessId: string, references: readonly string[]): Promise<Map<string, BookedPayment>> {
    const bookings = new Map<string, BookedPayment>();
    const unique = [...new Set(references)];
    for (let i = 0; i < unique.length; i += REFERENCE_CHUNK) {
      const keys = unique.slice(i, i + REFERENCE_CHUNK).map(paymentIdempotencyKey);
      const entries = await this.db.journalEntry.findMany({
        where: { businessId, source: JournalSource.PAYMENT, idempotencyKey: { in: keys } },
        select: entryColumns,
      });
      for (const entry of entries) {
        const booking = toBooking(entry);
        if (booking) bookings.set(booking.reference, booking);
      }
    }
    return bookings;
  }

  async listBookingsBetween(businessId: string, from: Date, before: Date): Promise<BookedPayment[]> {
    const entries = await this.db.journalEntry.findMany({
      where: {
        businessId,
        source: JournalSource.PAYMENT,
        idempotencyKey: { startsWith: PAYMENT_KEY_PREFIX },
        occurredAt: { gte: from, lt: before },
      },
      select: entryColumns,
      orderBy: { occurredAt: "asc" },
    });
    return entries.map(toBooking).filter((b): b is BookedPayment => b !== null);
  }

  async startRun(businessId: string, period: ReconciliationPeriod, startedAt: Date): Promise<string> {
    const run = await this.db.reconciliationRun.create({
      data: { businessId, periodStart: period.start, periodEnd: period.end, startedAt },
      select: { id: true },
    });
    return run.id;
  }

  async completeRun(runId: string, outcome: RunOutcome, finishedAt: Date): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const run = await tx.reconciliationRun.update({
        where: { id: runId, status: ReconciliationRunStatus.RUNNING },
        data: {
          status: ReconciliationRunStatus.COMPLETED,
          settlementsChecked: outcome.settlementsChecked,
          transactionsChecked: outcome.transactionsChecked,
          issueCount: outcome.findings.length,
          finishedAt,
        },
        select: { businessId: true },
      });
      if (outcome.findings.length > 0) {
        await tx.reconciliationIssue.createMany({
          data: outcome.findings.map((finding) => ({ ...finding, runId, businessId: run.businessId })),
        });
      }
    });
  }

  async failRun(runId: string, reason: string, finishedAt: Date): Promise<void> {
    await this.db.reconciliationRun.updateMany({
      where: { id: runId, status: ReconciliationRunStatus.RUNNING },
      data: { status: ReconciliationRunStatus.FAILED, failureReason: clampReason(reason), finishedAt },
    });
  }

  latestRun(businessId: string): Promise<StoredRun | null> {
    return this.db.reconciliationRun.findFirst({
      where: { businessId },
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      select: runColumns,
    });
  }
}

/** Array-backed store for unit tests. Bookings are added directly. */
export class InMemoryReconciliationStore implements ReconciliationStore {
  readonly connected: string[] = [];
  readonly bookings: (BookedPayment & { readonly businessId: string })[] = [];
  readonly runs: StoredRun[] = [];
  private nextId = 1;

  async listConnectedBusinessIds(): Promise<string[]> {
    return [...this.connected].sort();
  }

  async findBookings(businessId: string, references: readonly string[]): Promise<Map<string, BookedPayment>> {
    const wanted = new Set(references);
    return new Map(
      this.bookings
        .filter((b) => b.businessId === businessId && wanted.has(b.reference))
        .map(({ businessId: _, ...booking }) => [booking.reference, booking]),
    );
  }

  async listBookingsBetween(businessId: string, from: Date, before: Date): Promise<BookedPayment[]> {
    return this.bookings
      .filter((b) => b.businessId === businessId && b.occurredAt >= from && b.occurredAt < before)
      .map(({ businessId: _, ...booking }) => booking);
  }

  async startRun(businessId: string, period: ReconciliationPeriod, startedAt: Date): Promise<string> {
    const id = `run_${this.nextId++}`;
    this.runs.push({
      id,
      businessId,
      status: ReconciliationRunStatus.RUNNING,
      periodStart: period.start,
      periodEnd: period.end,
      settlementsChecked: 0,
      transactionsChecked: 0,
      issueCount: 0,
      startedAt,
      finishedAt: null,
      failureReason: null,
      issues: [],
    });
    return id;
  }

  async completeRun(runId: string, outcome: RunOutcome, finishedAt: Date): Promise<void> {
    this.update(runId, (run) => ({
      ...run,
      status: ReconciliationRunStatus.COMPLETED,
      settlementsChecked: outcome.settlementsChecked,
      transactionsChecked: outcome.transactionsChecked,
      issueCount: outcome.findings.length,
      finishedAt,
      issues: outcome.findings.map((finding) => ({ ...finding, id: `issue_${this.nextId++}` })),
    }));
  }

  async failRun(runId: string, reason: string, finishedAt: Date): Promise<void> {
    this.update(runId, (run) => ({
      ...run,
      status: ReconciliationRunStatus.FAILED,
      failureReason: clampReason(reason),
      finishedAt,
    }));
  }

  async latestRun(businessId: string): Promise<StoredRun | null> {
    const runs = this.runs.filter((run) => run.businessId === businessId);
    return runs.reduce<StoredRun | null>((latest, run) => (!latest || run.startedAt >= latest.startedAt ? run : latest), null);
  }

  /** Only RUNNING runs change, as with the conditional updates in Postgres. */
  private update(runId: string, change: (run: StoredRun) => StoredRun): void {
    const index = this.runs.findIndex((run) => run.id === runId && run.status === ReconciliationRunStatus.RUNNING);
    if (index >= 0) this.runs[index] = change(this.runs[index]!);
  }
}
