import { InvoiceStatus } from "@akonta/db";
import { isoDay } from "@/lib/dates";

/** An invoice's status as owners think of it: an open invoice past its due date is overdue. */
export type InvoiceState = "draft" | "open" | "overdue" | "paid" | "void";

const STATES: Readonly<Record<InvoiceStatus, InvoiceState>> = {
  [InvoiceStatus.DRAFT]: "draft",
  [InvoiceStatus.OPEN]: "open",
  [InvoiceStatus.PAID]: "paid",
  [InvoiceStatus.VOID]: "void",
};

/**
 * "Overdue" is worked out rather than stored, so it is right the moment a day ends with no job
 * to flip it. The due date itself is still on time: overdue starts the day after, in Ghana.
 */
export function invoiceState(
  invoice: { readonly status: InvoiceStatus; readonly dueDate: string | null },
  now: Date,
): InvoiceState {
  const state = STATES[invoice.status];
  // ISO dates compare correctly as text.
  return state === "open" && invoice.dueDate !== null && invoice.dueDate < isoDay(now) ? "overdue" : state;
}
