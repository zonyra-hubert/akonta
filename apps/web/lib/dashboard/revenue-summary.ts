import type { LedgerReports } from "@akonta/ledger";
import { PERIOD_KEYS, dashboardPeriods, type PeriodKey } from "./periods";
import { compareRevenue, type RevenueChange } from "./revenue-change";

/** One revenue figure on the dashboard. */
export interface RevenueFigure {
  readonly period: PeriodKey;
  readonly revenuePesewas: number;
  readonly change: RevenueChange;
}

/**
 * Loads revenue today, this week and this month, each against the same stretch of the period
 * before. Figures come from the ledger, never from the payments table, so the dashboard always
 * agrees with the books.
 *
 * @param now passed in (once per request) so every figure is cut off at the same instant.
 */
export async function loadRevenueSummary(
  reports: LedgerReports,
  businessId: string,
  now: Date,
): Promise<RevenueFigure[]> {
  const periods = dashboardPeriods(now);
  return Promise.all(
    PERIOD_KEYS.map(async (period) => {
      const { current, previous } = periods[period];
      const [revenuePesewas, previousPesewas] = await Promise.all([
        reports.revenue(businessId, current),
        reports.revenue(businessId, previous),
      ]);
      return { period, revenuePesewas, change: compareRevenue(revenuePesewas, previousPesewas) };
    }),
  );
}
