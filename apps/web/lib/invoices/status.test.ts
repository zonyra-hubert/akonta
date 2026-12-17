import { InvoiceStatus } from "@akonta/db";
import { describe, expect, it } from "vitest";
import { invoiceState } from "./status";

const NOW = new Date("2026-12-17T23:30:00.000Z");
const open = (dueDate: string | null) => ({ status: InvoiceStatus.OPEN, dueDate });

describe("invoiceState", () => {
  it("is overdue from the day after the due date", () => {
    expect(invoiceState(open("2026-12-16"), NOW)).toBe("overdue");
    expect(invoiceState(open("2026-12-17"), NOW)).toBe("open");
    expect(invoiceState(open("2026-12-17"), new Date("2026-12-18T00:00:00.000Z"))).toBe("overdue");
  });

  it("is never overdue without a due date", () => {
    expect(invoiceState(open(null), NOW)).toBe("open");
  });

  it.each([
    [InvoiceStatus.PAID, "paid"],
    [InvoiceStatus.VOID, "void"],
    [InvoiceStatus.DRAFT, "draft"],
  ])("does not call a %s invoice overdue", (status, expected) => {
    expect(invoiceState({ status, dueDate: "2026-01-01" }, NOW)).toBe(expected);
  });
});
