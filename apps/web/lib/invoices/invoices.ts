import { InvoiceStatus, PaymentStatus, type Prisma, type PrismaClient } from "@akonta/db";

/** How many invoices the list shows, newest first. */
export const INVOICE_LIST_LIMIT = 100;

export interface InvoiceListItem {
  readonly id: string;
  readonly number: string;
  readonly status: InvoiceStatus;
  readonly customerName: string;
  readonly amountPesewas: number;
  /** A calendar date, YYYY-MM-DD. */
  readonly dueDate: string | null;
}

/** Everything the invoice page shows. */
export interface InvoiceDetails extends InvoiceListItem {
  readonly customerEmail: string | null;
  readonly description: string | null;
  readonly amountPaidPesewas: number;
  readonly issuedAt: Date | null;
  readonly paidAt: Date | null;
  /** The Paystack checkout to share, while the invoice is waiting for it to be paid. */
  readonly paymentUrl: string | null;
}

/** What the business is still owed across its open invoices. */
export interface Outstanding {
  readonly invoiceCount: number;
  readonly owedPesewas: number;
}

const listSelect = {
  id: true,
  number: true,
  status: true,
  amountPesewas: true,
  dueDate: true,
  customer: { select: { name: true, email: true } },
} as const satisfies Prisma.InvoiceSelect;

type ListRow = Prisma.InvoiceGetPayload<{ select: typeof listSelect }>;

function toListItem(row: ListRow): InvoiceListItem {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    customerName: row.customer.name,
    amountPesewas: row.amountPesewas,
    // Prisma reads a DATE as midnight UTC, so the first ten characters are the stored day.
    dueDate: row.dueDate?.toISOString().slice(0, 10) ?? null,
  };
}

/** The business's latest invoices of any status, newest first. */
export async function listInvoices(
  db: PrismaClient,
  businessId: string,
  limit: number = INVOICE_LIST_LIMIT,
): Promise<InvoiceListItem[]> {
  const rows = await db.invoice.findMany({
    where: { businessId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit,
    select: listSelect,
  });
  return rows.map(toListItem);
}

/** One invoice, or null when the business has none with this id (it may be someone else's). */
export async function findInvoice(
  db: PrismaClient,
  businessId: string,
  invoiceId: string,
): Promise<InvoiceDetails | null> {
  const row = await db.invoice.findFirst({
    where: { id: invoiceId, businessId },
    select: {
      ...listSelect,
      description: true,
      amountPaidPesewas: true,
      issuedAt: true,
      paidAt: true,
      payments: {
        where: { status: PaymentStatus.PENDING, checkoutUrl: { not: null } },
        take: 1,
        select: { checkoutUrl: true },
      },
    },
  });
  if (!row) return null;
  return {
    ...toListItem(row),
    customerEmail: row.customer.email,
    description: row.description,
    amountPaidPesewas: row.amountPaidPesewas,
    issuedAt: row.issuedAt,
    paidAt: row.paidAt,
    paymentUrl: row.status === InvoiceStatus.OPEN ? (row.payments[0]?.checkoutUrl ?? null) : null,
  };
}

/** Adds up what is still owed in the database, so it covers invoices past the list's limit. */
export async function loadOutstanding(db: PrismaClient, businessId: string): Promise<Outstanding> {
  const { _count, _sum } = await db.invoice.aggregate({
    where: { businessId, status: InvoiceStatus.OPEN },
    _count: true,
    _sum: { amountPesewas: true, amountPaidPesewas: true },
  });
  return {
    invoiceCount: _count,
    owedPesewas: (_sum.amountPesewas ?? 0) - (_sum.amountPaidPesewas ?? 0),
  };
}
