import {
  AccountType,
  DEFAULT_CHART_OF_ACCOUNTS,
  EntrySide,
  JournalSource,
  SYSTEM_ACCOUNT_CODES,
} from "@akonta/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ArchivedAccountError,
  IdempotencyConflictError,
  InvalidEntryError,
  UnbalancedEntryError,
  UnknownAccountError,
} from "./errors.js";
import { InMemoryLedgerRepository, type InMemoryAccount } from "./in-memory-repository.js";
import { createLedgerService, type LedgerService } from "./ledger-service.js";
import { IdempotencyKeyTakenError } from "./repository.js";
import type { PostEntryInput } from "./schema.js";

const BUSINESS = "biz_ama";
const OTHER_BUSINESS = "biz_kofi";
const { PAYSTACK_BALANCE, PAYMENT_FEES, SALES_REVENUE, CASH } = SYSTEM_ACCOUNT_CODES;

function chartFor(businessId: string): InMemoryAccount[] {
  return DEFAULT_CHART_OF_ACCOUNTS.map((t) => ({
    id: `${businessId}:${t.code}`,
    businessId,
    code: t.code,
    name: t.name,
    type: t.type,
    archivedAt: null,
  }));
}

/** A GHS 100 Paystack sale with a GHS 1.95 fee, settled net into the Paystack balance. */
function paystackSale(overrides: Partial<PostEntryInput> = {}): PostEntryInput {
  return {
    businessId: BUSINESS,
    occurredAt: "2026-12-08T09:30:00.000Z",
    description: "Paystack payment T123",
    source: JournalSource.PAYMENT,
    idempotencyKey: "paystack:charge.success:T123",
    lines: [
      { accountCode: PAYSTACK_BALANCE, side: EntrySide.DEBIT, amountPesewas: 9_805 },
      { accountCode: PAYMENT_FEES, side: EntrySide.DEBIT, amountPesewas: 195 },
      { accountCode: SALES_REVENUE, side: EntrySide.CREDIT, amountPesewas: 10_000 },
    ],
    ...overrides,
  };
}

let repository: InMemoryLedgerRepository;
let ledger: LedgerService;

beforeEach(() => {
  repository = new InMemoryLedgerRepository([...chartFor(BUSINESS), ...chartFor(OTHER_BUSINESS)]);
  ledger = createLedgerService(repository);
});

describe("postEntry", () => {
  it("posts a balanced entry with lines resolved to this business's accounts", async () => {
    const { entry, created } = await ledger.postEntry(paystackSale());

    expect(created).toBe(true);
    expect(repository.entries).toHaveLength(1);
    expect(entry.source).toBe(JournalSource.PAYMENT);
    expect(entry.lines.map((l) => [l.accountId, l.side, l.amountPesewas])).toEqual([
      [`${BUSINESS}:${PAYSTACK_BALANCE}`, EntrySide.DEBIT, 9_805],
      [`${BUSINESS}:${PAYMENT_FEES}`, EntrySide.DEBIT, 195],
      [`${BUSINESS}:${SALES_REVENUE}`, EntrySide.CREDIT, 10_000],
    ]);
  });

  it("allows several lines on the same account", async () => {
    const { entry } = await ledger.postEntry(
      paystackSale({
        idempotencyKey: undefined,
        lines: [
          { accountCode: CASH, side: EntrySide.DEBIT, amountPesewas: 300 },
          { accountCode: CASH, side: EntrySide.DEBIT, amountPesewas: 700 },
          { accountCode: SALES_REVENUE, side: EntrySide.CREDIT, amountPesewas: 1_000 },
        ],
      }),
    );
    expect(entry.lines).toHaveLength(3);
  });

  it("rejects an unbalanced entry and writes nothing", async () => {
    const unbalanced = paystackSale({
      lines: [
        { accountCode: PAYSTACK_BALANCE, side: EntrySide.DEBIT, amountPesewas: 10_000 },
        { accountCode: SALES_REVENUE, side: EntrySide.CREDIT, amountPesewas: 9_999 },
      ],
    });
    await expect(ledger.postEntry(unbalanced)).rejects.toBeInstanceOf(UnbalancedEntryError);
    expect(repository.entries).toHaveLength(0);
  });

  it("rejects malformed input before touching the repository", async () => {
    const spy = vi.spyOn(repository, "findAccountsByCode");
    await expect(ledger.postEntry({ businessId: BUSINESS })).rejects.toBeInstanceOf(
      InvalidEntryError,
    );
    expect(spy).not.toHaveBeenCalled();
  });

  it("rejects account codes missing from the chart and names each one once", async () => {
    const input = paystackSale({
      lines: [
        { accountCode: "9999", side: EntrySide.DEBIT, amountPesewas: 50 },
        { accountCode: "9999", side: EntrySide.DEBIT, amountPesewas: 50 },
        { accountCode: SALES_REVENUE, side: EntrySide.CREDIT, amountPesewas: 100 },
      ],
    });
    const error = await ledger.postEntry(input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnknownAccountError);
    expect((error as UnknownAccountError).accountCodes).toEqual(["9999"]);
    expect(repository.entries).toHaveLength(0);
  });

  it("never posts to another business's accounts", async () => {
    repository.accounts.push({
      id: "kofi-only",
      businessId: OTHER_BUSINESS,
      code: "7000",
      name: "Kofi's special account",
      type: AccountType.EXPENSE,
      archivedAt: null,
    });
    const input = paystackSale({
      lines: [
        { accountCode: "7000", side: EntrySide.DEBIT, amountPesewas: 100 },
        { accountCode: CASH, side: EntrySide.CREDIT, amountPesewas: 100 },
      ],
    });
    await expect(ledger.postEntry(input)).rejects.toBeInstanceOf(UnknownAccountError);
  });

  it("rejects archived accounts", async () => {
    const fees = repository.accounts.find((a) => a.id === `${BUSINESS}:${PAYMENT_FEES}`)!;
    repository.accounts[repository.accounts.indexOf(fees)] = { ...fees, archivedAt: new Date() };

    const error = await ledger.postEntry(paystackSale()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ArchivedAccountError);
    expect((error as ArchivedAccountError).accountCodes).toEqual([PAYMENT_FEES]);
  });
});

describe("postEntry idempotency", () => {
  it("returns the original entry when the same event is posted twice", async () => {
    const first = await ledger.postEntry(paystackSale());
    const second = await ledger.postEntry(paystackSale());

    expect(second.created).toBe(false);
    expect(second.entry.id).toBe(first.entry.id);
    expect(repository.entries).toHaveLength(1);
  });

  it("treats a reworded description or reordered lines as the same transaction", async () => {
    await ledger.postEntry(paystackSale());
    const original = paystackSale();
    const retry = await ledger.postEntry({
      ...original,
      description: "Paystack payment T123 (retry)",
      lines: [...original.lines].reverse(),
    });
    expect(retry.created).toBe(false);
  });

  it("refuses a reused key that describes a different transaction", async () => {
    await ledger.postEntry(paystackSale());
    const different = paystackSale({
      lines: [
        { accountCode: PAYSTACK_BALANCE, side: EntrySide.DEBIT, amountPesewas: 20_000 },
        { accountCode: SALES_REVENUE, side: EntrySide.CREDIT, amountPesewas: 20_000 },
      ],
    });
    await expect(ledger.postEntry(different)).rejects.toBeInstanceOf(IdempotencyConflictError);
    expect(repository.entries).toHaveLength(1);
  });

  it("scopes keys per business", async () => {
    await ledger.postEntry(paystackSale());
    const { created } = await ledger.postEntry(paystackSale({ businessId: OTHER_BUSINESS }));
    expect(created).toBe(true);
    expect(repository.entries).toHaveLength(2);
  });

  it("posts entries without a key every time", async () => {
    await ledger.postEntry(paystackSale({ idempotencyKey: undefined }));
    await ledger.postEntry(paystackSale({ idempotencyKey: undefined }));
    expect(repository.entries).toHaveLength(2);
  });

  it("returns the winner when a concurrent post takes the key first", async () => {
    // Simulate the race: our lookup sees no entry, then another request inserts first.
    const winner = await ledger.postEntry(paystackSale());
    const lookup = vi.spyOn(repository, "findEntryByIdempotencyKey");
    lookup.mockResolvedValueOnce(null);

    const result = await ledger.postEntry(paystackSale());
    expect(result).toEqual({ entry: winner.entry, created: false });
    expect(repository.entries).toHaveLength(1);
  });

  it("rethrows a key collision it cannot resolve", async () => {
    vi.spyOn(repository, "insertEntry").mockRejectedValueOnce(
      new IdempotencyKeyTakenError("paystack:charge.success:T123"),
    );
    await expect(ledger.postEntry(paystackSale())).rejects.toBeInstanceOf(
      IdempotencyKeyTakenError,
    );
  });

  it("propagates unexpected repository failures", async () => {
    vi.spyOn(repository, "insertEntry").mockRejectedValueOnce(new Error("connection reset"));
    await expect(ledger.postEntry(paystackSale())).rejects.toThrow("connection reset");
  });
});
