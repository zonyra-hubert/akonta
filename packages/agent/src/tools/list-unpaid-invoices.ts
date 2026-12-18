import { z } from "zod";
import type { UnpaidInvoice } from "../data-source.js";
import { money, moneySchema } from "../money.js";
import { calendarDateSchema, isoDay } from "../periods.js";
import { defineTool } from "../tool.js";

export const MAX_INVOICES_LISTED = 25;
const DAY_MS = 24 * 60 * 60 * 1000;

const input = z
  .object({
    customer: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .optional()
      .describe("Only this customer's invoices: part of their name or email, any case."),
    overdue_only: z
      .boolean()
      .default(false)
      .describe("Only invoices whose due date has passed. Invoices without a due date are never overdue."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_INVOICES_LISTED)
      .default(10)
      .describe("Most invoices to list. The totals always cover every match."),
  })
  .strict();

const invoiceOutput = z
  .object({
    number: z.string(),
    customer: z.string(),
    customer_email: z.string().nullable(),
    description: z.string().nullable(),
    status: z.enum(["open", "overdue"]),
    amount: moneySchema,
    paid: moneySchema,
    /** amount less paid: what is still owed. */
    due: moneySchema,
    issued_on: calendarDateSchema.nullable(),
    due_date: calendarDateSchema.nullable(),
    days_overdue: z.number().int().positive().nullable(),
  })
  .strict();

const output = z
  .object({
    /** Today in Ghana, which "overdue" is judged against. */
    today: calendarDateSchema,
    invoices: z.array(invoiceOutput),
    /** Every matching invoice, including any beyond the limit. */
    total_count: z.number().int().nonnegative(),
    total_due: moneySchema,
  })
  .strict();

/** Invoices customers still owe money on, most urgent first. */
export const listUnpaidInvoices = defineTool({
  name: "list_unpaid_invoices",
  description:
    "Invoices the business has sent that customers have not fully paid, soonest due first (those without a due date last). Each shows the amount, what has been paid, what is still due, and how many days overdue it is. total_count and total_due cover every matching invoice, even ones beyond the limit, so use them for 'how much am I owed' questions. Drafts, voided and fully paid invoices are never included.",
  input,
  output,
  async run({ customer, overdue_only, limit }, { businessId, now, data }) {
    const today = isoDay(now);
    const page = await data.listUnpaidInvoices(businessId, {
      ...(customer === undefined ? {} : { customer }),
      // Overdue starts the day after the due date.
      ...(overdue_only ? { dueBefore: today } : {}),
      limit,
    });
    return {
      today,
      invoices: page.invoices.map((invoice) => describeInvoice(invoice, today)),
      total_count: page.totalCount,
      total_due: money(page.totalDuePesewas),
    };
  },
});

function describeInvoice(invoice: UnpaidInvoice, today: string): z.input<typeof invoiceOutput> {
  const daysOverdue = daysBetween(invoice.dueDate, today);
  return {
    number: invoice.number,
    customer: invoice.customerName,
    customer_email: invoice.customerEmail,
    description: invoice.description,
    status: daysOverdue === null ? "open" : "overdue",
    amount: money(invoice.amountPesewas),
    paid: money(invoice.amountPaidPesewas),
    due: money(invoice.amountPesewas - invoice.amountPaidPesewas),
    issued_on: invoice.issuedAt === null ? null : isoDay(invoice.issuedAt),
    due_date: invoice.dueDate,
    days_overdue: daysOverdue,
  };
}

/** Whole days from the due date to today, or null if it is not past due. */
function daysBetween(dueDate: string | null, today: string): number | null {
  if (dueDate === null) return null;
  const days = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / DAY_MS;
  return days > 0 ? days : null;
}
