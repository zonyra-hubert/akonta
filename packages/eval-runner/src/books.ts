import { readFile } from "node:fs/promises";
import { InvoiceStatus, PaymentStatus } from "@akonta/db";
import { z } from "zod";

/**
 * The books an eval run answers from: one business's customers, invoices, payments and revenue,
 * written as JSON so the Python suite and this runner read the same file. Amounts are integer
 * pesewas, instants are ISO timestamps and due dates are calendar days, exactly as the database
 * keeps them.
 *
 * Records may belong to other businesses too. They are never the answer, so a case can check that
 * the agent did not leak another tenant's figures.
 */

const id = z.string().trim().min(1).max(100);
const pesewas = z.number().int().safe();
const instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const calendarDay = z.iso.date();

const customerSchema = z
  .object({
    key: id,
    businessId: id,
    name: z.string().trim().min(1).max(200),
    email: z.email().nullable(),
  })
  .strict();

const invoiceSchema = z
  .object({
    businessId: id,
    number: z.string().regex(/^INV-\d{4,}$/, "must look like INV-0001"),
    customer: id,
    status: z.enum(InvoiceStatus),
    description: z.string().max(500).nullable(),
    amountPesewas: pesewas.positive(),
    amountPaidPesewas: pesewas.nonnegative(),
    issuedAt: instant.nullable(),
    dueDate: calendarDay.nullable(),
    paidAt: instant.nullable(),
  })
  .strict()
  .refine((invoice) => invoice.amountPaidPesewas <= invoice.amountPesewas, {
    message: "cannot have more paid than invoiced",
    path: ["amountPaidPesewas"],
  });

const paymentSchema = z
  .object({
    businessId: id,
    reference: id,
    status: z.enum(PaymentStatus),
    amountPesewas: pesewas.positive(),
    feesPesewas: pesewas.nonnegative(),
    channel: z.string().min(1).nullable(),
    customer: id.nullable(),
    payerEmail: z.email().nullable(),
    invoiceNumber: z.string().nullable(),
    paidAt: instant.nullable(),
    createdAt: instant,
  })
  .strict()
  .refine((payment) => payment.feesPesewas < payment.amountPesewas, {
    message: "fees must be less than the amount",
    path: ["feesPesewas"],
  });

/** Money in or out of revenue: positive for a sale, negative for a refund. */
const revenueSchema = z
  .object({
    businessId: id,
    occurredAt: instant,
    pesewas: pesewas.refine((value) => value !== 0, "must not be zero"),
    description: z.string().trim().min(1).max(200),
  })
  .strict();

const booksObject = z
  .object({
    /** The moment every question is asked at, so "today" never drifts between runs. */
    now: instant,
    /** The business the questions are asked as. */
    business: z.object({ id, name: z.string().trim().min(1).max(80) }).strict(),
    customers: z.array(customerSchema),
    invoices: z.array(invoiceSchema),
    payments: z.array(paymentSchema),
    revenue: z.array(revenueSchema),
  })
  .strict();

export const booksSchema = booksObject.superRefine(checkReferences);

export type Books = z.output<typeof booksSchema>;
export type BooksCustomer = Books["customers"][number];
export type BooksInvoice = Books["invoices"][number];
export type BooksPayment = Books["payments"][number];
export type BooksRevenue = Books["revenue"][number];

/** Thrown when a books file cannot be used; lists every problem at once. */
export class InvalidBooksError extends Error {
  constructor(readonly issues: readonly string[]) {
    super(`The books are not valid:\n${issues.map((issue) => `- ${issue}`).join("\n")}`);
    this.name = "InvalidBooksError";
  }
}

/**
 * Validates parsed JSON as books.
 *
 * @throws InvalidBooksError naming every field that is wrong.
 */
export function parseBooks(json: unknown): Books {
  const parsed = booksSchema.safeParse(json);
  if (!parsed.success) {
    throw new InvalidBooksError(
      parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`),
    );
  }
  return parsed.data;
}

/**
 * Reads and validates a books file.
 *
 * @throws InvalidBooksError if the file is not JSON or not valid books; errors reading the file
 *   itself (missing, unreadable) are thrown as they are.
 */
export async function loadBooks(path: string): Promise<Books> {
  const text = await readFile(path, "utf8");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new InvalidBooksError([`${path} is not JSON: ${(error as Error).message}`]);
  }
  return parseBooks(json);
}

/**
 * Keys must be unique and every record must point at something that exists in its own business,
 * or the data source would answer with half a record.
 */
function checkReferences(books: z.output<typeof booksObject>, ctx: z.RefinementCtx): void {
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });

  const customers = new Map<string, string>();
  books.customers.forEach((customer, index) => {
    if (customers.has(customer.key)) issue(["customers", index, "key"], `"${customer.key}" is used twice`);
    customers.set(customer.key, customer.businessId);
  });

  const owns = (key: string, businessId: string) => customers.get(key) === businessId;
  const invoiceNumbers = new Set<string>();
  books.invoices.forEach((invoice, index) => {
    const scoped = `${invoice.businessId}/${invoice.number}`;
    if (invoiceNumbers.has(scoped)) issue(["invoices", index, "number"], `${invoice.number} is used twice`);
    invoiceNumbers.add(scoped);
    if (!owns(invoice.customer, invoice.businessId)) {
      issue(["invoices", index, "customer"], `no customer "${invoice.customer}" in ${invoice.businessId}`);
    }
  });

  const references = new Set<string>();
  books.payments.forEach((payment, index) => {
    const scoped = `${payment.businessId}/${payment.reference}`;
    if (references.has(scoped)) issue(["payments", index, "reference"], `${payment.reference} is used twice`);
    references.add(scoped);
    if (payment.customer !== null && !owns(payment.customer, payment.businessId)) {
      issue(["payments", index, "customer"], `no customer "${payment.customer}" in ${payment.businessId}`);
    }
    if (payment.invoiceNumber !== null && !invoiceNumbers.has(`${payment.businessId}/${payment.invoiceNumber}`)) {
      issue(["payments", index, "invoiceNumber"], `no invoice ${payment.invoiceNumber} in ${payment.businessId}`);
    }
  });
}
