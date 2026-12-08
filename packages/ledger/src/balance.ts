import { EntrySide } from "@akonta/db";
import { UnbalancedEntryError } from "./errors.js";
import { sumPesewas } from "./money.js";

/** The minimum a line needs for balance checks. */
export interface SidedAmount {
  readonly side: EntrySide;
  readonly amountPesewas: number;
}

export interface EntryTotals {
  readonly debitPesewas: number;
  readonly creditPesewas: number;
}

/** Sums the debit and credit columns of a set of lines separately. */
export function entryTotals(lines: readonly SidedAmount[]): EntryTotals {
  return {
    debitPesewas: sumPesewas(amountsOn(lines, EntrySide.DEBIT)),
    creditPesewas: sumPesewas(amountsOn(lines, EntrySide.CREDIT)),
  };
}

/** True when total debits equal total credits. */
export function isBalanced(lines: readonly SidedAmount[]): boolean {
  const { debitPesewas, creditPesewas } = entryTotals(lines);
  return debitPesewas === creditPesewas;
}

/**
 * The core double-entry rule: every entry's debits must equal its credits.
 * Because amounts are integer pesewas the comparison is exact; there is no tolerance.
 *
 * @returns the totals, so callers can log or store them.
 * @throws UnbalancedEntryError when the columns differ.
 */
export function assertBalanced(lines: readonly SidedAmount[]): EntryTotals {
  const totals = entryTotals(lines);
  if (totals.debitPesewas !== totals.creditPesewas) {
    throw new UnbalancedEntryError(totals.debitPesewas, totals.creditPesewas);
  }
  return totals;
}

function* amountsOn(lines: readonly SidedAmount[], side: EntrySide): Generator<number> {
  for (const line of lines) {
    if (line.side === side) yield line.amountPesewas;
  }
}
