import { EntrySide, JournalSource } from "@akonta/db";
import { z } from "zod";
import { InvalidEntryError, type LedgerIssue } from "./errors.js";
import { MAX_LINE_PESEWAS } from "./money.js";

/** Most lines a single entry may have; real entries rarely need more than a handful. */
export const MAX_LINES_PER_ENTRY = 100;

/** One debit or credit of a journal entry, addressed by account code. */
export const journalLineInputSchema = z.object({
  /** Code from the business's chart of accounts, e.g. "4000". */
  accountCode: z
    .string()
    .trim()
    .regex(/^[0-9A-Za-z-]{1,20}$/, "must be 1-20 letters, digits or dashes"),
  side: z.enum(EntrySide),
  amountPesewas: z
    .number()
    .int("must be a whole number of pesewas")
    .positive("must be greater than zero")
    .max(MAX_LINE_PESEWAS, `must be at most ${MAX_LINE_PESEWAS} pesewas`),
  memo: z.string().trim().max(200).optional(),
});

/** Everything needed to post one journal entry. */
export const postEntryInputSchema = z
  .object({
    businessId: z.string().trim().min(1, "is required"),
    /** When the business event happened. Accepts a Date or an ISO-8601 string. */
    occurredAt: z.coerce.date({ error: "must be a valid date" }),
    description: z.string().trim().min(1, "is required").max(500),
    source: z.enum(JournalSource).default(JournalSource.MANUAL),
    /**
     * Makes posting safe to retry: a second post with the same key returns the first
     * entry instead of creating a duplicate. Use a key derived from the source event,
     * e.g. "paystack:charge.success:<reference>".
     */
    idempotencyKey: z.string().trim().min(1).max(200).optional(),
    lines: z
      .array(journalLineInputSchema)
      .min(2, "an entry needs at least two lines")
      .max(MAX_LINES_PER_ENTRY, `an entry may have at most ${MAX_LINES_PER_ENTRY} lines`),
  })
  .superRefine((entry, ctx) => {
    const sides = new Set(entry.lines.map((line) => line.side));
    if (entry.lines.length >= 2 && (!sides.has(EntrySide.DEBIT) || !sides.has(EntrySide.CREDIT))) {
      ctx.addIssue({
        code: "custom",
        path: ["lines"],
        message: "an entry needs at least one debit and one credit line",
      });
    }
  });

/** Raw input accepted by {@link parsePostEntryInput} (dates may still be strings). */
export type PostEntryInput = z.input<typeof postEntryInputSchema>;
/** A validated entry with defaults applied and strings trimmed. */
export type PostEntry = z.output<typeof postEntryInputSchema>;
export type JournalLineInput = z.output<typeof journalLineInputSchema>;

/**
 * Validates untrusted input into a {@link PostEntry}.
 *
 * Checks shape only; whether debits equal credits is checked by `assertBalanced`, and
 * whether the accounts exist is checked against the database when posting.
 *
 * @throws InvalidEntryError listing every problem found.
 */
export function parsePostEntryInput(input: unknown): PostEntry {
  const result = postEntryInputSchema.safeParse(input);
  if (!result.success) {
    throw new InvalidEntryError(toIssues(result.error));
  }
  return result.data;
}

function toIssues(error: z.ZodError): LedgerIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    message: issue.message,
  }));
}
