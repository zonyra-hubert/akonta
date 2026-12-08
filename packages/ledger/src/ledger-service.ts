import { assertBalanced } from "./balance.js";
import {
  ArchivedAccountError,
  IdempotencyConflictError,
  UnknownAccountError,
} from "./errors.js";
import {
  IdempotencyKeyTakenError,
  type LedgerAccount,
  type LedgerRepository,
  type NewJournalEntry,
  type PostedEntry,
} from "./repository.js";
import { parsePostEntryInput, type PostEntry } from "./schema.js";

export interface PostEntryResult {
  readonly entry: PostedEntry;
  /** False when the idempotency key matched an earlier, identical entry. */
  readonly created: boolean;
}

export interface LedgerService {
  /**
   * Validates and posts one journal entry.
   *
   * Order of checks: input shape, then debits == credits, then idempotent replay, then
   * that every account exists in this business and is not archived. Nothing is written
   * unless every check passes, and the entry and its lines are written atomically.
   *
   * @throws InvalidEntryError, UnbalancedEntryError, UnknownAccountError,
   *   ArchivedAccountError or IdempotencyConflictError.
   */
  postEntry(input: unknown): Promise<PostEntryResult>;
}

export function createLedgerService(repository: LedgerRepository): LedgerService {
  return {
    async postEntry(input) {
      const entry = parsePostEntryInput(input);
      assertBalanced(entry.lines);

      if (entry.idempotencyKey) {
        const existing = await repository.findEntryByIdempotencyKey(
          entry.businessId,
          entry.idempotencyKey,
        );
        if (existing) return replay(entry, existing);
      }

      const accounts = await resolveAccounts(repository, entry);
      try {
        return { entry: await repository.insertEntry(toNewEntry(entry, accounts)), created: true };
      } catch (error) {
        if (!(error instanceof IdempotencyKeyTakenError)) throw error;
        // A concurrent post with the same key won the race; treat ours as its retry.
        const winner = await repository.findEntryByIdempotencyKey(
          entry.businessId,
          error.idempotencyKey,
        );
        if (!winner) throw error;
        return replay(entry, winner);
      }
    },
  };
}

/** Looks up every account code used by the entry and rejects unknown or archived ones. */
async function resolveAccounts(
  repository: LedgerRepository,
  entry: PostEntry,
): Promise<Map<string, LedgerAccount>> {
  const codes = [...new Set(entry.lines.map((line) => line.accountCode))];
  const found = await repository.findAccountsByCode(entry.businessId, codes);
  const byCode = new Map(found.map((account) => [account.code, account]));

  const unknown = codes.filter((code) => !byCode.has(code));
  if (unknown.length > 0) throw new UnknownAccountError(unknown);

  const archived = codes.filter((code) => byCode.get(code)?.archivedAt);
  if (archived.length > 0) throw new ArchivedAccountError(archived);

  return byCode;
}

function toNewEntry(entry: PostEntry, accounts: Map<string, LedgerAccount>): NewJournalEntry {
  return {
    businessId: entry.businessId,
    occurredAt: entry.occurredAt,
    description: entry.description,
    source: entry.source,
    idempotencyKey: entry.idempotencyKey ?? null,
    lines: entry.lines.map((line) => ({
      // resolveAccounts guarantees every code is present.
      accountId: accounts.get(line.accountCode)!.id,
      side: line.side,
      amountPesewas: line.amountPesewas,
      memo: line.memo ?? null,
    })),
  };
}

/**
 * Returns the earlier entry when a retry describes the same transaction, and refuses
 * when a reused key describes a different one (a bug in the caller, never a retry).
 */
function replay(entry: PostEntry, existing: PostedEntry): PostEntryResult {
  if (fingerprint(entry) !== fingerprint(existing)) {
    throw new IdempotencyConflictError(entry.idempotencyKey ?? "", existing.id);
  }
  return { entry: existing, created: false };
}

interface FingerprintSource {
  readonly occurredAt: Date;
  readonly source: string;
  readonly lines: readonly { accountCode: string; side: string; amountPesewas: number }[];
}

/**
 * What makes two entries "the same transaction": when it happened, where it came from
 * and the money movements. Descriptions and memos are free text and may be reworded.
 */
function fingerprint({ occurredAt, source, lines }: FingerprintSource): string {
  const movements = lines
    .map((line) => `${line.accountCode}:${line.side}:${line.amountPesewas}`)
    .sort();
  return JSON.stringify([occurredAt.toISOString(), source, movements]);
}
