import { z } from "zod";
import { MAX_INVOICE_DESCRIPTION, MIN_INVOICE_PESEWAS, type CreateInvoiceParams } from "../actions.js";
import type { CustomerMatch } from "../data-source.js";
import { ActionNotPossibleError } from "../errors.js";
import { cediAmountSchema, money, moneySchema } from "../money.js";
import { calendarDateSchema, isoDay } from "../periods.js";
import { defineTool, type ToolContext } from "../tool.js";
import { formatDay, propose, proposalOutputFields } from "./proposals.js";

const NAME = "create_invoice" as const;
/** Furthest ahead a due date may be set. */
export const MAX_DUE_IN_DAYS = 365;
/** How many candidates to look at, and to name when a customer is ambiguous. */
const CUSTOMER_CANDIDATES = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

const input = z
  .object({
    customer: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .describe("Who to invoice: their name, part of it, or their email, as the owner said it. Must be an existing customer."),
    amount_ghs: cediAmountSchema
      .refine((pesewas) => pesewas >= MIN_INVOICE_PESEWAS, "must be at least 0.10")
      .describe("The amount to invoice, in cedis, e.g. 500 or 19.99. At least 0.10."),
    description: z
      .string()
      .trim()
      .min(1)
      .max(MAX_INVOICE_DESCRIPTION)
      .optional()
      .describe("What the invoice is for, in the owner's words, e.g. 'Catering, office party'."),
    due_in_days: z
      .number()
      .int()
      .min(0)
      .max(MAX_DUE_IN_DAYS)
      .optional()
      .describe("Days from today until it is due: 7 for 'due in a week', 0 for today. Prefer this to due_date."),
    due_date: calendarDateSchema
      .optional()
      .describe("A due date the owner named exactly, as YYYY-MM-DD. Leave out both due fields for no due date."),
  })
  .strict()
  .refine((value) => value.due_in_days === undefined || value.due_date === undefined, {
    message: "give due_in_days or due_date, not both",
    path: ["due_date"],
  });

const output = z
  .object({
    ...proposalOutputFields,
    action: z.literal(NAME),
    invoice: z
      .object({
        customer: z.string(),
        customer_email: z.string().nullable(),
        amount: moneySchema,
        description: z.string().nullable(),
        due_date: calendarDateSchema.nullable(),
      })
      .strict(),
  })
  .strict();

/**
 * Prepares an invoice for the owner to approve. Resolves the customer to exactly one of the
 * business's own, works out the due date on the server, and stores a proposal; the invoice is
 * only issued if the owner approves it.
 */
export const createInvoice = defineTool({
  name: NAME,
  description:
    "Prepares a new invoice to one of the business's existing customers and asks the owner to approve it. It does NOT create the invoice: nothing changes until the owner presses Approve in the chat. Use it when the owner asks you to invoice or bill someone. If the customer is not found or the name fits several, the error says what to ask the owner.",
  input,
  output,
  async run({ customer: search, amount_ghs, description, due_in_days, due_date }, context) {
    const customer = await resolveCustomer(search, context);
    const today = isoDay(context.now);
    const dueDate = due_date ?? (due_in_days === undefined ? null : addDays(today, due_in_days));
    if (dueDate !== null) checkDueDate(dueDate, today);

    const params: CreateInvoiceParams = {
      customerId: customer.id,
      amountPesewas: amount_ghs,
      description: description ?? null,
      dueDate,
    };
    const proposed = await propose(NAME, { kind: NAME, params, summary: summarize(customer, params) }, context);
    return {
      ...proposed,
      action: NAME,
      invoice: {
        customer: customer.name,
        customer_email: customer.email,
        amount: money(params.amountPesewas),
        description: params.description,
        due_date: dueDate,
      },
    };
  },
});

/**
 * Exactly one customer for what the owner said: the only match, or the one whose whole name or
 * email it is. Anything else goes back to the model to ask the owner, never a guess.
 */
async function resolveCustomer(search: string, { businessId, data }: ToolContext): Promise<CustomerMatch> {
  const page = await data.findCustomers(businessId, { search, limit: CUSTOMER_CANDIDATES });
  const [only] = page.customers;
  if (page.totalCount === 1 && only) return only;
  if (page.totalCount === 0) {
    throw new ActionNotPossibleError(
      NAME,
      `No customer matches "${search}". Ask the owner to check the name, or to add them on the Customers page first.`,
    );
  }
  const wanted = search.toLowerCase();
  const exact = page.customers.filter((c) => c.name.toLowerCase() === wanted || c.email?.toLowerCase() === wanted);
  if (exact.length === 1 && exact[0]) return exact[0];

  const names = page.customers.map((c) => (c.email ? `${c.name} (${c.email})` : c.name)).join(", ");
  const more = page.totalCount > page.customers.length ? `, and ${page.totalCount - page.customers.length} more` : "";
  throw new ActionNotPossibleError(NAME, `"${search}" fits more than one customer: ${names}${more}. Ask the owner which one they mean.`);
}

function checkDueDate(dueDate: string, today: string): void {
  if (dueDate < today) {
    throw new ActionNotPossibleError(NAME, `The due date ${dueDate} has already passed. Ask the owner for a later one.`);
  }
  if (dueDate > addDays(today, MAX_DUE_IN_DAYS)) {
    throw new ActionNotPossibleError(NAME, "The due date is more than a year away. Ask the owner for a sooner one.");
  }
}

/** A calendar day plus whole days. Ghana has no daylight saving, so a day is always 24 hours. */
function addDays(day: string, days: number): string {
  return isoDay(new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS));
}

/** "Invoice Ama Mensah GHS 500.00 for Catering, due 31 Dec 2026". */
function summarize(customer: CustomerMatch, { amountPesewas, description, dueDate }: CreateInvoiceParams): string {
  const what = description ? ` for ${description}` : "";
  const when = dueDate ? `, due ${formatDay(dueDate)}` : "";
  return `Invoice ${customer.name} ${money(amountPesewas).formatted}${what}${when}`;
}
