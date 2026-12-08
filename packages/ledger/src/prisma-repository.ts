import { Prisma, type PrismaClient } from "@akonta/db";
import {
  IdempotencyKeyTakenError,
  type LedgerAccount,
  type LedgerRepository,
  type NewJournalEntry,
  type PostedEntry,
} from "./repository.js";

/** Prisma error code for a unique constraint violation. */
const UNIQUE_VIOLATION = "P2002";

const entryInclude = {
  lines: {
    include: { account: { select: { code: true } } },
    orderBy: { id: "asc" },
  },
} satisfies Prisma.JournalEntryInclude;

type EntryRow = Prisma.JournalEntryGetPayload<{ include: typeof entryInclude }>;

/** The production {@link LedgerRepository}, backed by PostgreSQL through Prisma. */
export class PrismaLedgerRepository implements LedgerRepository {
  constructor(private readonly db: PrismaClient) {}

  async findAccountsByCode(businessId: string, codes: readonly string[]): Promise<LedgerAccount[]> {
    if (codes.length === 0) return [];
    return this.db.account.findMany({
      where: { businessId, code: { in: [...codes] } },
      select: { id: true, code: true, name: true, type: true, archivedAt: true },
    });
  }

  async findEntryByIdempotencyKey(
    businessId: string,
    idempotencyKey: string,
  ): Promise<PostedEntry | null> {
    const row = await this.db.journalEntry.findUnique({
      where: { businessId_idempotencyKey: { businessId, idempotencyKey } },
      include: entryInclude,
    });
    return row ? toPostedEntry(row) : null;
  }

  /**
   * A nested create runs in a single transaction, so the entry and all of its lines are
   * committed together or not at all.
   */
  async insertEntry(entry: NewJournalEntry): Promise<PostedEntry> {
    try {
      const row = await this.db.journalEntry.create({
        data: {
          businessId: entry.businessId,
          occurredAt: entry.occurredAt,
          description: entry.description,
          source: entry.source,
          idempotencyKey: entry.idempotencyKey,
          lines: {
            create: entry.lines.map((line) => ({
              accountId: line.accountId,
              side: line.side,
              amountPesewas: line.amountPesewas,
              memo: line.memo,
            })),
          },
        },
        include: entryInclude,
      });
      return toPostedEntry(row);
    } catch (error) {
      // (business_id, idempotency_key) is the only unique constraint an insert can hit:
      // ids are generated, and journal_lines has no unique columns of its own.
      if (entry.idempotencyKey && isUniqueViolation(error)) {
        throw new IdempotencyKeyTakenError(entry.idempotencyKey);
      }
      throw error;
    }
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === UNIQUE_VIOLATION
  );
}

function toPostedEntry(row: EntryRow): PostedEntry {
  return {
    id: row.id,
    businessId: row.businessId,
    occurredAt: row.occurredAt,
    description: row.description,
    source: row.source,
    idempotencyKey: row.idempotencyKey,
    createdAt: row.createdAt,
    lines: row.lines.map((line) => ({
      id: line.id,
      accountId: line.accountId,
      accountCode: line.account.code,
      side: line.side,
      amountPesewas: line.amountPesewas,
      memo: line.memo,
    })),
  };
}
