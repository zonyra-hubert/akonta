import { randomUUID } from "node:crypto";
import type { AccountType } from "@akonta/db";
import { entryTotals, type EntryTotals } from "./balance.js";
import { isWithin, type DateRange } from "./date-range.js";
import type { LedgerReportRepository } from "./reports.js";
import {
  IdempotencyKeyTakenError,
  type LedgerAccount,
  type LedgerRepository,
  type NewJournalEntry,
  type PostedEntry,
} from "./repository.js";

/** An account seeded into the in-memory store, tagged with its business. */
export interface InMemoryAccount extends LedgerAccount {
  readonly businessId: string;
}

/**
 * A {@link LedgerRepository} backed by arrays, for unit tests of code that posts entries or
 * reports on them. It honours the same contract as the Prisma repositories, including the
 * per-business unique idempotency key.
 */
export class InMemoryLedgerRepository implements LedgerRepository, LedgerReportRepository {
  readonly accounts: InMemoryAccount[];
  readonly entries: PostedEntry[] = [];

  constructor(accounts: readonly InMemoryAccount[] = []) {
    this.accounts = [...accounts];
  }

  async findAccountsByCode(businessId: string, codes: readonly string[]): Promise<LedgerAccount[]> {
    return this.accounts.filter((a) => a.businessId === businessId && codes.includes(a.code));
  }

  async findEntryByIdempotencyKey(
    businessId: string,
    idempotencyKey: string,
  ): Promise<PostedEntry | null> {
    return (
      this.entries.find(
        (e) => e.businessId === businessId && e.idempotencyKey === idempotencyKey,
      ) ?? null
    );
  }

  async insertEntry(entry: NewJournalEntry): Promise<PostedEntry> {
    if (entry.idempotencyKey) {
      const taken = await this.findEntryByIdempotencyKey(entry.businessId, entry.idempotencyKey);
      if (taken) throw new IdempotencyKeyTakenError(entry.idempotencyKey);
    }
    const posted: PostedEntry = {
      id: randomUUID(),
      businessId: entry.businessId,
      occurredAt: entry.occurredAt,
      description: entry.description,
      source: entry.source,
      idempotencyKey: entry.idempotencyKey,
      createdAt: new Date(),
      lines: entry.lines.map((line) => ({
        id: randomUUID(),
        accountId: line.accountId,
        accountCode: this.accountWithId(line.accountId).code,
        side: line.side,
        amountPesewas: line.amountPesewas,
        memo: line.memo,
      })),
    };
    this.entries.push(posted);
    return posted;
  }

  async sumLinesByAccountType(businessId: string, type: AccountType, range: DateRange): Promise<EntryTotals> {
    const lines = this.entries
      .filter((entry) => entry.businessId === businessId && isWithin(entry.occurredAt, range))
      .flatMap((entry) => entry.lines)
      .filter((line) => this.accountWithId(line.accountId).type === type);
    return entryTotals(lines);
  }

  private accountWithId(accountId: string): InMemoryAccount {
    const account = this.accounts.find((a) => a.id === accountId);
    if (!account) throw new Error(`No account with id ${accountId}`);
    return account;
  }
}
