import { EntrySide, JournalSource } from "@akonta/db";
import { describe, expect, it } from "vitest";
import { InvalidEntryError } from "./errors.js";
import { MAX_LINE_PESEWAS } from "./money.js";
import { MAX_LINES_PER_ENTRY, parsePostEntryInput, type PostEntryInput } from "./schema.js";

/** A GHS 50 cash sale: debit cash, credit sales revenue. */
function saleInput(overrides: Partial<PostEntryInput> = {}): PostEntryInput {
  return {
    businessId: "biz_1",
    occurredAt: "2026-12-08T10:00:00.000Z",
    description: "Cash sale",
    lines: [
      { accountCode: "1000", side: EntrySide.DEBIT, amountPesewas: 5_000 },
      { accountCode: "4000", side: EntrySide.CREDIT, amountPesewas: 5_000 },
    ],
    ...overrides,
  };
}

function issuesOf(input: unknown) {
  try {
    parsePostEntryInput(input);
  } catch (error) {
    expect(error).toBeInstanceOf(InvalidEntryError);
    return (error as InvalidEntryError).issues;
  }
  throw new Error("expected parsePostEntryInput to throw");
}

describe("parsePostEntryInput", () => {
  it("accepts a valid entry and applies defaults", () => {
    const entry = parsePostEntryInput(saleInput());
    expect(entry.source).toBe(JournalSource.MANUAL);
    expect(entry.occurredAt).toEqual(new Date("2026-12-08T10:00:00.000Z"));
    expect(entry.idempotencyKey).toBeUndefined();
  });

  it("trims strings", () => {
    const entry = parsePostEntryInput(
      saleInput({ description: "  Cash sale  ", idempotencyKey: " key-1 " }),
    );
    expect(entry.description).toBe("Cash sale");
    expect(entry.idempotencyKey).toBe("key-1");
  });

  it("accepts Date objects for occurredAt", () => {
    const when = new Date("2026-01-01T00:00:00.000Z");
    expect(parsePostEntryInput(saleInput({ occurredAt: when })).occurredAt).toEqual(when);
  });

  it("rejects non-object input", () => {
    expect(() => parsePostEntryInput(null)).toThrow(InvalidEntryError);
    expect(() => parsePostEntryInput("entry")).toThrow(InvalidEntryError);
  });

  it("rejects an invalid date", () => {
    expect(issuesOf(saleInput({ occurredAt: "not a date" }))).toContainEqual({
      path: "occurredAt",
      message: "must be a valid date",
    });
  });

  it("rejects a blank description and business", () => {
    const paths = issuesOf(saleInput({ description: "   ", businessId: "" })).map((i) => i.path);
    expect(paths).toEqual(expect.arrayContaining(["description", "businessId"]));
  });

  it("rejects an unknown source", () => {
    const input = { ...saleInput(), source: "SOMETHING_ELSE" };
    expect(issuesOf(input).map((i) => i.path)).toContain("source");
  });

  it("rejects a blank idempotency key", () => {
    expect(issuesOf(saleInput({ idempotencyKey: "  " })).map((i) => i.path)).toContain(
      "idempotencyKey",
    );
  });

  it.each([
    ["zero", 0],
    ["negative", -100],
    ["fractional", 10.5],
    ["too large", MAX_LINE_PESEWAS + 1],
  ])("rejects a %s line amount and points at the line", (_label, amountPesewas) => {
    const input = saleInput({
      lines: [
        { accountCode: "1000", side: EntrySide.DEBIT, amountPesewas: 5_000 },
        { accountCode: "4000", side: EntrySide.CREDIT, amountPesewas },
      ],
    });
    expect(issuesOf(input).map((i) => i.path)).toContain("lines.1.amountPesewas");
  });

  it("rejects malformed account codes", () => {
    const input = saleInput({
      lines: [
        { accountCode: "10 00", side: EntrySide.DEBIT, amountPesewas: 5_000 },
        { accountCode: "", side: EntrySide.CREDIT, amountPesewas: 5_000 },
      ],
    });
    expect(issuesOf(input).map((i) => i.path)).toEqual(
      expect.arrayContaining(["lines.0.accountCode", "lines.1.accountCode"]),
    );
  });

  it("rejects an entry with a single line", () => {
    const input = saleInput({
      lines: [{ accountCode: "1000", side: EntrySide.DEBIT, amountPesewas: 5_000 }],
    });
    expect(issuesOf(input)).toContainEqual({
      path: "lines",
      message: "an entry needs at least two lines",
    });
  });

  it("rejects an entry whose lines are all on one side", () => {
    const input = saleInput({
      lines: [
        { accountCode: "1000", side: EntrySide.DEBIT, amountPesewas: 5_000 },
        { accountCode: "1010", side: EntrySide.DEBIT, amountPesewas: 5_000 },
      ],
    });
    expect(issuesOf(input)).toContainEqual({
      path: "lines",
      message: "an entry needs at least one debit and one credit line",
    });
  });

  it("rejects more than the maximum number of lines", () => {
    const lines = Array.from({ length: MAX_LINES_PER_ENTRY + 1 }, (_, i) => ({
      accountCode: i === 0 ? "4000" : "1000",
      side: i === 0 ? EntrySide.CREDIT : EntrySide.DEBIT,
      amountPesewas: 1,
    }));
    expect(issuesOf(saleInput({ lines })).map((i) => i.path)).toContain("lines");
  });

  it("reports every problem at once, not just the first", () => {
    const issues = issuesOf({ businessId: "", description: "", lines: [] });
    expect(issues.length).toBeGreaterThanOrEqual(3);
  });
});
