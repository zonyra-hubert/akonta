import { EntrySide, type AccountType, type PrismaClient } from "@akonta/db";
import type { EntryTotals } from "./balance.js";
import type { DateRange } from "./date-range.js";
import type { LedgerReportRepository } from "./reports.js";

/** The production {@link LedgerReportRepository}: PostgreSQL does the adding up. */
export class PrismaLedgerReportRepository implements LedgerReportRepository {
  constructor(private readonly db: PrismaClient) {}

  async sumLinesByAccountType(
    businessId: string,
    type: AccountType,
    { from, to }: DateRange,
  ): Promise<EntryTotals> {
    const rows = await this.db.journalLine.groupBy({
      by: ["side"],
      where: {
        // Lines carry no business id of their own, so scope both tables they hang off.
        account: { businessId, type },
        entry: { businessId, occurredAt: { gte: from, lt: to } },
      },
      _sum: { amountPesewas: true },
    });
    // A side nobody posted to has no row at all.
    const totalOn = (side: EntrySide) => rows.find((row) => row.side === side)?._sum.amountPesewas ?? 0;
    return { debitPesewas: totalOn(EntrySide.DEBIT), creditPesewas: totalOn(EntrySide.CREDIT) };
  }
}
