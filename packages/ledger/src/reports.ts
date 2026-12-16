import { AccountType } from "@akonta/db";
import type { EntryTotals } from "./balance.js";
import { assertDateRange, type DateRange } from "./date-range.js";

/**
 * Read side of the ledger. Separate from `LedgerRepository` so code that only reports on the
 * books is never handed something that can write to them.
 */
export interface LedgerReportRepository {
  /**
   * Totals the debit and credit columns of every line posted to the business's accounts of one
   * type, for entries that occurred within the half-open range. Zeroes when there are none.
   */
  sumLinesByAccountType(businessId: string, type: AccountType, range: DateRange): Promise<EntryTotals>;
}

export interface LedgerReports {
  /**
   * Net revenue in pesewas for entries that occurred within the range: credits to revenue
   * accounts (sales) less debits (refunds and corrections). Negative when more was handed back
   * than sold.
   *
   * @throws InvalidDateRangeError if the dates do not form a range.
   */
  revenue(businessId: string, range: DateRange): Promise<number>;
}

/**
 * Creates the reports over a repository.
 *
 * @example
 * const reports = createLedgerReports(new PrismaLedgerReportRepository(getPrisma()));
 * await reports.revenue(businessId, { from: startOfDay, to: now }); // 1_250_00
 */
export function createLedgerReports(repository: LedgerReportRepository): LedgerReports {
  return {
    async revenue(businessId, range) {
      assertDateRange(range);
      const totals = await repository.sumLinesByAccountType(businessId, AccountType.REVENUE, range);
      // Revenue accounts grow with credits, so that is the positive direction.
      return totals.creditPesewas - totals.debitPesewas;
    },
  };
}
