import { ReconciliationRunStatus } from "@akonta/db";
import { PaystackError, collectPages, type PaystackClient } from "@akonta/paystack";
import { PaystackConnectionError } from "../paystack/connection-service.js";
import { compareSettlements, type SettlementWithTransactions } from "./compare.js";
import type { ReconciliationPeriod, ReconciliationStore } from "./reconciliation-store.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/** How far back a run looks by default: two weeks of settlements. */
export const DEFAULT_PERIOD_DAYS = 14;
/**
 * How long Paystack may take to settle a payment before it counts as late. Paystack Ghana
 * settles on the next business day, so three days covers a weekend.
 */
export const DEFAULT_SETTLEMENT_GRACE_DAYS = 3;

export interface ReconcileBusinessOptions {
  readonly store: ReconciliationStore;
  /** A Paystack client authenticated as the business (PaystackConnections.clientFor). */
  readonly clientFor: (businessId: string) => Promise<PaystackClient>;
  readonly periodDays?: number;
  readonly settlementGraceDays?: number;
  /** Cap on pages walked per Paystack list; see collectPages. */
  readonly maxPages?: number;
  readonly now?: () => Date;
  /** Called with errors that are not Paystack's, which the stored reason does not spell out. */
  readonly onUnexpectedError?: (error: unknown, businessId: string) => void;
}

/** What a finished run found, for logs and the job's return value. */
export interface ReconciliationSummary {
  readonly runId: string;
  readonly businessId: string;
  readonly status: typeof ReconciliationRunStatus.COMPLETED;
  readonly settlementsChecked: number;
  readonly transactionsChecked: number;
  readonly issueCount: number;
}

/**
 * Reconciles one business: compares its Paystack settlements over the last `periodDays` with
 * its ledger, and stores the run and every mismatch.
 *
 * A run is always recorded, even when it cannot finish: it is marked FAILED with a reason the
 * owner can act on, and the error is rethrown so the caller (the job) can decide to retry.
 */
export type ReconcileBusiness = (businessId: string) => Promise<ReconciliationSummary>;

export function createReconcileBusiness({
  store,
  clientFor,
  periodDays = DEFAULT_PERIOD_DAYS,
  settlementGraceDays = DEFAULT_SETTLEMENT_GRACE_DAYS,
  maxPages,
  now = () => new Date(),
  onUnexpectedError = (error, businessId) => console.error(`Reconciliation for business ${businessId} failed`, error),
}: ReconcileBusinessOptions): ReconcileBusiness {
  if (!Number.isInteger(periodDays) || periodDays < 1) throw new RangeError("periodDays must be a positive integer");
  if (!Number.isInteger(settlementGraceDays) || settlementGraceDays < 0) {
    throw new RangeError("settlementGraceDays must be a non-negative integer");
  }

  return async (businessId) => {
    const period = periodEndingAt(now(), periodDays);
    const runId = await store.startRun(businessId, period, now());

    try {
      const client = await clientFor(businessId);
      const settlements = await fetchSettlements(client, period, maxPages);
      const references = settlements.flatMap(({ transactions }) => transactions.map((t) => t.reference));
      const booked = await store.findBookings(businessId, references);
      const dueBy = new Date(period.end.getTime() - settlementGraceDays * DAY_MS);
      const dueForSettlement =
        dueBy > period.start ? await store.listBookingsBetween(businessId, period.start, dueBy) : [];

      const comparison = compareSettlements({ settlements, booked, dueForSettlement });
      await store.completeRun(runId, comparison, now());
      return {
        runId,
        businessId,
        status: ReconciliationRunStatus.COMPLETED,
        settlementsChecked: comparison.settlementsChecked,
        transactionsChecked: comparison.transactionsChecked,
        issueCount: comparison.findings.length,
      };
    } catch (error) {
      const reason = failureReason(error);
      if (reason === UNEXPECTED_FAILURE) onUnexpectedError(error, businessId);
      await store.failRun(runId, reason, now());
      throw error;
    }
  };
}

/** The `days` days up to `end`. */
export function periodEndingAt(end: Date, days: number): ReconciliationPeriod {
  return { start: new Date(end.getTime() - days * DAY_MS), end };
}

/**
 * Every settlement in the period with every transaction in it. Paystack's `to` is inclusive,
 * so it is asked for up to the last millisecond before the period ends.
 */
async function fetchSettlements(
  client: PaystackClient,
  period: ReconciliationPeriod,
  maxPages: number | undefined,
): Promise<SettlementWithTransactions[]> {
  const to = new Date(period.end.getTime() - 1);
  const settlements = await collectPages(
    (page) => client.listSettlements({ from: period.start, to, page }),
    maxPages === undefined ? {} : { maxPages },
  );
  const result: SettlementWithTransactions[] = [];
  // One settlement at a time: Paystack rate-limits, and a run is not in a hurry.
  for (const settlement of settlements) {
    const transactions = await collectPages(
      (page) => client.listSettlementTransactions(settlement.id, { page }),
      maxPages === undefined ? {} : { maxPages },
    );
    result.push({ settlement, transactions });
  }
  return result;
}

const UNEXPECTED_FAILURE = "Something went wrong on our side while reconciling. It will be tried again.";

/** Why a run failed, in words an owner can act on. Never an internal error message. */
export function failureReason(error: unknown): string {
  if (error instanceof PaystackConnectionError) {
    return error.code === "NOT_CONNECTED"
      ? "Paystack is not connected, so there were no settlements to check."
      : error.message;
  }
  if (error instanceof PaystackError) {
    switch (error.code) {
      case "AUTHENTICATION_FAILED":
        return "Paystack no longer accepts the saved secret key. Reconnect Paystack to resume reconciliation.";
      case "UNAVAILABLE":
        return "Paystack did not respond while we fetched settlements. It will be tried again.";
      case "TOO_MANY_PAGES":
        return "There were too many settlements to check in one run.";
      default:
        return "Paystack sent settlements we could not read.";
    }
  }
  return UNEXPECTED_FAILURE;
}
