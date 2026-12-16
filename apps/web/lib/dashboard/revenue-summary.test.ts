import { EntrySide, SYSTEM_ACCOUNT_CODES, defaultAccountsFor } from "@akonta/db";
import { InMemoryLedgerRepository, createLedgerReports, createLedgerService } from "@akonta/ledger";
import { describe, expect, it } from "vitest";
import { loadRevenueSummary } from "./revenue-summary";

const BUSINESS = "biz_ama";
/** A Wednesday afternoon. */
const NOW = new Date("2026-12-16T14:00:00.000Z");

/** Books holding one cash sale per `[occurredAt, pesewas]` pair. */
async function booksWith(sales: readonly (readonly [string, number])[]) {
  const repository = new InMemoryLedgerRepository(
    defaultAccountsFor(BUSINESS).map(({ code, name, type }) => ({
      id: code,
      businessId: BUSINESS,
      code,
      name,
      type,
      archivedAt: null,
    })),
  );
  const ledger = createLedgerService(repository);
  for (const [occurredAt, amountPesewas] of sales) {
    await ledger.postEntry({
      businessId: BUSINESS,
      occurredAt,
      description: "Cash sale",
      lines: [
        { accountCode: SYSTEM_ACCOUNT_CODES.CASH, side: EntrySide.DEBIT, amountPesewas },
        { accountCode: SYSTEM_ACCOUNT_CODES.SALES_REVENUE, side: EntrySide.CREDIT, amountPesewas },
      ],
    });
  }
  return createLedgerReports(repository);
}

describe("loadRevenueSummary", () => {
  it("nests today inside the week and the week inside the month", async () => {
    const reports = await booksWith([
      ["2026-12-16T09:00:00Z", 1_000],
      ["2026-12-14T09:00:00Z", 20_000],
      ["2026-12-02T09:00:00Z", 300_000],
    ]);
    const summary = await loadRevenueSummary(reports, BUSINESS, NOW);
    expect(summary.map(({ period, revenuePesewas }) => [period, revenuePesewas])).toEqual([
      ["today", 1_000],
      ["week", 21_000],
      ["month", 321_000],
    ]);
  });

  it("compares today with yesterday only up to the same time of day", async () => {
    const reports = await booksWith([
      ["2026-12-16T09:00:00Z", 1_500],
      ["2026-12-15T09:00:00Z", 1_000],
      // Yesterday evening: today has not got that far yet.
      ["2026-12-15T20:00:00Z", 90_000],
    ]);
    const [today] = await loadRevenueSummary(reports, BUSINESS, NOW);
    expect(today).toEqual({ period: "today", revenuePesewas: 1_500, change: { kind: "up", percent: 50 } });
  });

  it("is all zeroes with nothing to compare on new books", async () => {
    const summary = await loadRevenueSummary(await booksWith([]), BUSINESS, NOW);
    expect(summary).toHaveLength(3);
    for (const figure of summary) {
      expect(figure).toMatchObject({ revenuePesewas: 0, change: { kind: "no-baseline" } });
    }
  });

  it("fails rather than showing a partial summary when the ledger cannot be read", async () => {
    const reports = { revenue: () => Promise.reject(new Error("database down")) };
    await expect(loadRevenueSummary(reports, BUSINESS, NOW)).rejects.toThrow("database down");
  });
});
