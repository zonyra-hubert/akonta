import { randomUUID } from "node:crypto";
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
 * A {@link LedgerRepository} backed by arrays, for unit tests of code that posts entries.
 * It honours the same contract as the Prisma repository, including the per-business
 * unique idempotency key.
 */
export class InMemoryLedgerRepository implements LedgerRepository {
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
        accountCode: this.codeOf(line.accountId),
        side: line.side,
        amountPesewas: line.amountPesewas,
        memo: line.memo,
      })),
    };
    this.entries.push(posted);
    return posted;
  }

  private codeOf(accountId: string): string {
    const account = this.accounts.find((a) => a.id === accountId);
    if (!account) throw new Error(`No account with id ${accountId}`);
    return account.code;
  }
}
