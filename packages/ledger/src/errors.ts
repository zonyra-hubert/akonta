/**
 * Errors thrown by the ledger service. Each has a stable `code` so HTTP handlers and the
 * agent can map them to responses without string-matching messages.
 */

export type LedgerErrorCode =
  | "INVALID_ENTRY"
  | "UNBALANCED_ENTRY"
  | "UNKNOWN_ACCOUNT"
  | "ARCHIVED_ACCOUNT"
  | "IDEMPOTENCY_CONFLICT"
  | "INVALID_DATE_RANGE";

/** Base class for every error the ledger raises on purpose. */
export abstract class LedgerError extends Error {
  abstract readonly code: LedgerErrorCode;

  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** One problem found while validating an entry, pointing at the offending field. */
export interface LedgerIssue {
  /** Dotted path into the input, e.g. "lines.1.amountPesewas". Empty for the whole entry. */
  readonly path: string;
  readonly message: string;
}

/** The input is malformed: missing fields, bad amounts, too few lines and so on. */
export class InvalidEntryError extends LedgerError {
  readonly code = "INVALID_ENTRY";

  constructor(readonly issues: readonly LedgerIssue[]) {
    super(`Invalid journal entry: ${issues.map(formatIssue).join("; ")}`);
  }
}

/** Total debits and total credits of an entry differ. */
export class UnbalancedEntryError extends LedgerError {
  readonly code = "UNBALANCED_ENTRY";

  constructor(
    readonly debitPesewas: number,
    readonly creditPesewas: number,
  ) {
    super(
      `Journal entry is unbalanced: debits ${debitPesewas} != credits ${creditPesewas} pesewas`,
    );
  }

  /** Debits minus credits; positive means the entry is debit-heavy. */
  get differencePesewas(): number {
    return this.debitPesewas - this.creditPesewas;
  }
}

/** A line names an account code that does not exist in the business's chart of accounts. */
export class UnknownAccountError extends LedgerError {
  readonly code = "UNKNOWN_ACCOUNT";

  constructor(readonly accountCodes: readonly string[]) {
    super(`Unknown account code(s): ${accountCodes.join(", ")}`);
  }
}

/** A line names an account that has been archived and can no longer be posted to. */
export class ArchivedAccountError extends LedgerError {
  readonly code = "ARCHIVED_ACCOUNT";

  constructor(readonly accountCodes: readonly string[]) {
    super(`Cannot post to archived account(s): ${accountCodes.join(", ")}`);
  }
}

/**
 * An entry with the same idempotency key already exists but describes a different
 * transaction. Replaying the *same* entry is not an error; it returns the original.
 */
export class IdempotencyConflictError extends LedgerError {
  readonly code = "IDEMPOTENCY_CONFLICT";

  constructor(
    readonly idempotencyKey: string,
    readonly existingEntryId: string,
  ) {
    super(
      `Idempotency key "${idempotencyKey}" was already used by entry ${existingEntryId} with different contents`,
    );
  }
}

/** A report was asked for over dates that do not form a range. */
export class InvalidDateRangeError extends LedgerError {
  readonly code = "INVALID_DATE_RANGE";

  constructor(problem: string) {
    super(`Invalid date range: ${problem}`);
  }
}

/** Narrows an unknown thrown value to a {@link LedgerError}. */
export function isLedgerError(error: unknown): error is LedgerError {
  return error instanceof LedgerError;
}

function formatIssue(issue: LedgerIssue): string {
  return issue.path ? `${issue.path}: ${issue.message}` : issue.message;
}
