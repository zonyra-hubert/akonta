import { EntrySide, SYSTEM_ACCOUNT_CODES, defaultAccountsFor } from "@akonta/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InvalidDateRangeError } from "./errors.js";
import { InMemoryLedgerRepository, type InMemoryAccount } from "./in-memory-repository.js";
import { createLedgerService, type LedgerService } from "./ledger-service.js";
import { createLedgerReports, type LedgerReports } from "./reports.js";

const { CASH, PAYSTACK_BALANCE, PAYMENT_FEES, SALES_REVENUE, BANK } = SYSTEM_ACCOUNT_CODES;
const AMA = "biz_ama";
const KOFI = "biz_kofi";
const today = { from: new Date("2026-12-16T00:00:00.000Z"), to: new Date("2026-12-17T00:00:00.000Z") };
const NOON = "2026-12-16T12:00:00.000Z";

function accountsOf(businessId: string): InMemoryAccount[] {
  return [
    ...defaultAccountsFor(businessId).map(({ code, name, type }) => ({ code, name, type })),
    { code: "4100", name: "Delivery income", type: "REVENUE" as const },
  ].map((account) => ({ ...account, id: `${businessId}:${account.code}`, businessId, archivedAt: null }));
}

describe("createLedgerReports().revenue", () => {
  let repository: InMemoryLedgerRepository;
  let ledger: LedgerService;
  let reports: LedgerReports;

  beforeEach(() => {
    repository = new InMemoryLedgerRepository([...accountsOf(AMA), ...accountsOf(KOFI)]);
    ledger = createLedgerService(repository);
    reports = createLedgerReports(repository);
  });

  /** Posts a two-line entry: money moves from the `credit` account to the `debit` one. */
  function post(
    debit: string,
    credit: string,
    amountPesewas: number,
    { businessId = AMA, occurredAt = NOON }: { businessId?: string; occurredAt?: string } = {},
  ) {
    return ledger.postEntry({
      businessId,
      occurredAt,
      description: "Test entry",
      lines: [
        { accountCode: debit, side: EntrySide.DEBIT, amountPesewas },
        { accountCode: credit, side: EntrySide.CREDIT, amountPesewas },
      ],
    });
  }

  it("is zero when nothing was sold", async () => {
    await expect(reports.revenue(AMA, today)).resolves.toBe(0);
  });

  it("adds up sales across every revenue account", async () => {
    await post(CASH, SALES_REVENUE, 2_500);
    await post(CASH, SALES_REVENUE, 1_001);
    await post(CASH, "4100", 500);
    await expect(reports.revenue(AMA, today)).resolves.toBe(4_001);
  });

  it("counts a Paystack sale gross, before the fee", async () => {
    await ledger.postEntry({
      businessId: AMA,
      occurredAt: NOON,
      description: "Paystack payment",
      lines: [
        { accountCode: PAYSTACK_BALANCE, side: EntrySide.DEBIT, amountPesewas: 9_805 },
        { accountCode: PAYMENT_FEES, side: EntrySide.DEBIT, amountPesewas: 195 },
        { accountCode: SALES_REVENUE, side: EntrySide.CREDIT, amountPesewas: 10_000 },
      ],
    });
    await expect(reports.revenue(AMA, today)).resolves.toBe(10_000);
  });

  it("takes refunds off, and goes negative when they outweigh sales", async () => {
    await post(CASH, SALES_REVENUE, 2_000);
    await post(SALES_REVENUE, CASH, 500);
    await expect(reports.revenue(AMA, today)).resolves.toBe(1_500);

    await post(SALES_REVENUE, CASH, 4_000);
    await expect(reports.revenue(AMA, today)).resolves.toBe(-2_500);
  });

  it("ignores money that moves between the business's own accounts", async () => {
    await post(BANK, PAYSTACK_BALANCE, 50_000);
    await expect(reports.revenue(AMA, today)).resolves.toBe(0);
  });

  it("puts an entry at midnight in the day it starts, not the one it ends", async () => {
    const yesterday = { from: new Date("2026-12-15T00:00:00.000Z"), to: today.from };
    await post(CASH, SALES_REVENUE, 100, { occurredAt: "2026-12-15T23:59:59.999Z" });
    await post(CASH, SALES_REVENUE, 7_000, { occurredAt: today.from.toISOString() });
    await post(CASH, SALES_REVENUE, 30_000, { occurredAt: today.to.toISOString() });

    await expect(reports.revenue(AMA, yesterday)).resolves.toBe(100);
    await expect(reports.revenue(AMA, today)).resolves.toBe(7_000);
  });

  it("never mixes in another business's sales", async () => {
    await post(CASH, SALES_REVENUE, 2_500);
    await post(CASH, SALES_REVENUE, 99_999, { businessId: KOFI });
    await expect(reports.revenue(AMA, today)).resolves.toBe(2_500);
  });

  it("refuses a backwards range without querying", async () => {
    const sum = vi.spyOn(repository, "sumLinesByAccountType");
    await expect(reports.revenue(AMA, { from: today.to, to: today.from })).rejects.toBeInstanceOf(
      InvalidDateRangeError,
    );
    expect(sum).not.toHaveBeenCalled();
  });
});
