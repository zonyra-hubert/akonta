import type { AccountType, EntrySide, JournalSource } from "@akonta/db";

/**
 * Storage port for the ledger service. The service owns the rules (validation, balance,
 * idempotency); a repository only reads and writes rows. Production uses Prisma;
 * tests use an in-memory implementation.
 */
export interface LedgerRepository {
  /** Returns the business's accounts whose code is in `codes`, archived ones included. */
  findAccountsByCode(businessId: string, codes: readonly string[]): Promise<LedgerAccount[]>;

  /** Returns the entry posted with this idempotency key, or null. */
  findEntryByIdempotencyKey(businessId: string, idempotencyKey: string): Promise<PostedEntry | null>;

  /**
   * Inserts an entry and its lines atomically: either all rows are written or none.
   *
   * @throws IdempotencyKeyTakenError if another entry already uses the idempotency key
   *   (for example a concurrent retry that won the race).
   */
  insertEntry(entry: NewJournalEntry): Promise<PostedEntry>;
}

/** The account fields the ledger needs to validate a line. */
export interface LedgerAccount {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly type: AccountType;
  readonly archivedAt: Date | null;
}

/** A fully validated entry, with account codes resolved to ids, ready to store. */
export interface NewJournalEntry {
  readonly businessId: string;
  readonly occurredAt: Date;
  readonly description: string;
  readonly source: JournalSource;
  readonly idempotencyKey: string | null;
  readonly lines: readonly NewJournalLine[];
}

export interface NewJournalLine {
  readonly accountId: string;
  readonly side: EntrySide;
  readonly amountPesewas: number;
  readonly memo: string | null;
}

/** A stored entry as returned to callers. */
export interface PostedEntry {
  readonly id: string;
  readonly businessId: string;
  readonly occurredAt: Date;
  readonly description: string;
  readonly source: JournalSource;
  readonly idempotencyKey: string | null;
  readonly createdAt: Date;
  readonly lines: readonly PostedLine[];
}

export interface PostedLine {
  readonly id: string;
  readonly accountId: string;
  readonly accountCode: string;
  readonly side: EntrySide;
  readonly amountPesewas: number;
  readonly memo: string | null;
}

/**
 * Signal from {@link LedgerRepository.insertEntry} that the idempotency key is already in
 * use. Internal to the ledger: the service turns it into a replay or a conflict.
 */
export class IdempotencyKeyTakenError extends Error {
  constructor(readonly idempotencyKey: string) {
    super(`Idempotency key "${idempotencyKey}" is already in use`);
    this.name = "IdempotencyKeyTakenError";
  }
}
