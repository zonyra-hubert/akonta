import { getPrisma } from "@akonta/db";
import { PrismaLedgerReportRepository, createLedgerReports } from "@akonta/ledger";
import { loadRevenueSummary } from "@/lib/dashboard/revenue-summary";
import { RevenueCards } from "./revenue-cards";

/** Server Component: reads revenue from the ledger and renders the cards. */
export async function RevenueSection({ businessId, now }: { businessId: string; now: Date }) {
  const reports = createLedgerReports(new PrismaLedgerReportRepository(getPrisma()));
  return <RevenueCards figures={await loadRevenueSummary(reports, businessId, now)} />;
}
