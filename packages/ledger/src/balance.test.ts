import { EntrySide } from "@akonta/db";
import { describe, expect, it } from "vitest";
import { assertBalanced, entryTotals, isBalanced, type SidedAmount } from "./balance.js";
import { UnbalancedEntryError } from "./errors.js";

const debit = (amountPesewas: number): SidedAmount => ({ side: EntrySide.DEBIT, amountPesewas });
const credit = (amountPesewas: number): SidedAmount => ({ side: EntrySide.CREDIT, amountPesewas });

describe("entryTotals", () => {
  it("sums each side separately", () => {
    expect(entryTotals([debit(100), debit(250), credit(350)])).toEqual({
      debitPesewas: 350,
      creditPesewas: 350,
    });
  });

  it("returns zeros for no lines", () => {
    expect(entryTotals([])).toEqual({ debitPesewas: 0, creditPesewas: 0 });
  });
});

describe("assertBalanced", () => {
  it("accepts a simple two-line entry", () => {
    expect(assertBalanced([debit(5_000), credit(5_000)])).toEqual({
      debitPesewas: 5_000,
      creditPesewas: 5_000,
    });
  });

  it("accepts a split entry: a GHS 100 Paystack sale with a GHS 1.95 fee", () => {
    // Dr Paystack balance 98.05, Dr Fees 1.95, Cr Sales 100.00
    expect(() => assertBalanced([debit(9_805), debit(195), credit(10_000)])).not.toThrow();
  });

  it("rejects a debit-heavy entry and reports both totals", () => {
    const error = captureUnbalanced([debit(5_001), credit(5_000)]);
    expect(error.debitPesewas).toBe(5_001);
    expect(error.creditPesewas).toBe(5_000);
    expect(error.differencePesewas).toBe(1);
    expect(error.code).toBe("UNBALANCED_ENTRY");
  });

  it("rejects a credit-heavy entry with a negative difference", () => {
    expect(captureUnbalanced([debit(100), credit(60), credit(50)]).differencePesewas).toBe(-10);
  });

  it("is off by a single pesewa, not within a tolerance", () => {
    expect(isBalanced([debit(1_000_000), credit(999_999)])).toBe(false);
  });

  it("does not care about line order", () => {
    expect(isBalanced([credit(300), debit(100), credit(200), debit(400)])).toBe(true);
  });
});

function captureUnbalanced(lines: SidedAmount[]): UnbalancedEntryError {
  try {
    assertBalanced(lines);
  } catch (error) {
    expect(error).toBeInstanceOf(UnbalancedEntryError);
    return error as UnbalancedEntryError;
  }
  throw new Error("expected assertBalanced to throw");
}
