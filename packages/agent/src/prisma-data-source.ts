import { InvoiceStatus, type Prisma, type PrismaClient } from "@akonta/db";
import { PrismaLedgerReportRepository, createLedgerReports, type DateRange, type LedgerReports } from "@akonta/ledger";
import type {
  AgentDataSource,
  CustomerPage,
  CustomerQuery,
  FoundPayment,
  InvoiceSummary,
  PaymentPage,
  PaymentQuery,
  UnpaidInvoice,
  UnpaidInvoicePage,
  UnpaidInvoiceQuery,
} from "./data-source.js";
import { isoDay } from "./periods.js";

const invoiceSelect = {
  id: true,
  number: true,
  description: true,
  amountPesewas: true,
  amountPaidPesewas: true,
  issuedAt: true,
  dueDate: true,
  customer: { select: { name: true, email: true } },
} as const satisfies Prisma.InvoiceSelect;

const paymentSelect = {
  id: true,
  reference: true,
  status: true,
  amountPesewas: true,
  feesPesewas: true,
  channel: true,
  payerEmail: true,
  paidAt: true,
  createdAt: true,
  customer: { select: { name: true } },
  invoice: { select: { number: true } },
} as const satisfies Prisma.PaymentSelect;

type InvoiceRow = Prisma.InvoiceGetPayload<{ select: typeof invoiceSelect }>;
type PaymentRow = Prisma.PaymentGetPayload<{ select: typeof paymentSelect }>;

/**
 * The production {@link AgentDataSource}. Revenue comes from the ledger's own report so the agent
 * and the dashboard can never disagree; invoices and payments are read straight from their tables.
 * Every query filters by business id, and selects only the columns the tools report.
 */
export class PrismaAgentDataSource implements AgentDataSource {
  private readonly reports: LedgerReports;

  constructor(private readonly db: PrismaClient) {
    this.reports = createLedgerReports(new PrismaLedgerReportRepository(db));
  }

  revenue(businessId: string, range: DateRange): Promise<number> {
    return this.reports.revenue(businessId, range);
  }

  async listUnpaidInvoices(businessId: string, query: UnpaidInvoiceQuery): Promise<UnpaidInvoicePage> {
    const where = unpaidInvoicesWhere(this.db, businessId, query);
    // One transaction, so the list and the totals describe the same moment.
    const [rows, totals] = await this.db.$transaction([
      this.db.invoice.findMany({
        where,
        orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { issuedAt: "asc" }, { number: "asc" }],
        take: query.limit,
        select: invoiceSelect,
      }),
      this.db.invoice.aggregate({ where, _count: true, _sum: { amountPesewas: true, amountPaidPesewas: true } }),
    ]);
    return {
      invoices: rows.map(toUnpaidInvoice),
      totalCount: totals._count,
      // Every match is owed something (paid < amount), so the difference of the sums is exact.
      totalDuePesewas: (totals._sum.amountPesewas ?? 0) - (totals._sum.amountPaidPesewas ?? 0),
    };
  }

  async findPayments(businessId: string, query: PaymentQuery): Promise<PaymentPage> {
    const where = paymentsWhere(businessId, query);
    const [rows, totalCount] = await this.db.$transaction([
      this.db.payment.findMany({
        where,
        // The id breaks ties, so payments started in the same millisecond keep a stable order.
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: query.limit,
        select: paymentSelect,
      }),
      this.db.payment.count({ where }),
    ]);
    return { payments: rows.map(toFoundPayment), totalCount };
  }

  async findCustomers(businessId: string, query: CustomerQuery): Promise<CustomerPage> {
    const where = { businessId, ...customerMatching(query.search) };
    const [customers, totalCount] = await this.db.$transaction([
      this.db.customer.findMany({
        where,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: query.limit,
        select: { id: true, name: true, email: true },
      }),
      this.db.customer.count({ where }),
    ]);
    return { customers, totalCount };
  }

  async findInvoice(businessId: string, number: string): Promise<InvoiceSummary | null> {
    // (business_id, number) is unique, so this is an index lookup.
    const row = await this.db.invoice.findUnique({
      where: { businessId_number: { businessId, number } },
      select: {
        id: true,
        number: true,
        status: true,
        amountPesewas: true,
        amountPaidPesewas: true,
        dueDate: true,
        customer: { select: { name: true, email: true } },
      },
    });
    if (!row) return null;
    const { customer, dueDate, ...invoice } = row;
    return {
      ...invoice,
      customerName: customer.name,
      customerEmail: customer.email,
      dueDate: dueDate === null ? null : isoDay(dueDate),
    };
  }
}

function unpaidInvoicesWhere(db: PrismaClient, businessId: string, query: UnpaidInvoiceQuery): Prisma.InvoiceWhereInput {
  return {
    businessId,
    status: InvoiceStatus.OPEN,
    // Paid in full but not yet flipped to PAID still owes nothing.
    amountPaidPesewas: { lt: db.invoice.fields.amountPesewas },
    ...(query.dueBefore === undefined ? {} : { dueDate: { lt: new Date(`${query.dueBefore}T00:00:00.000Z`) } }),
    ...(query.customer === undefined ? {} : { customer: customerMatching(query.customer) }),
  };
}

function paymentsWhere(businessId: string, query: PaymentQuery): Prisma.PaymentWhereInput {
  const conditions: Prisma.PaymentWhereInput[] = [];
  if (query.range !== undefined) {
    const within = { gte: query.range.from, lt: query.range.to };
    // A payment sits in time when it was paid, or when it was started if it never was.
    conditions.push({ OR: [{ paidAt: within }, { paidAt: null, createdAt: within }] });
  }
  if (query.payer !== undefined) {
    conditions.push({
      OR: [{ payerEmail: { contains: query.payer, mode: "insensitive" } }, { customer: { is: customerMatching(query.payer) } }],
    });
  }
  return {
    businessId,
    ...(query.reference === undefined ? {} : { reference: query.reference }),
    ...(query.amountPesewas === undefined ? {} : { amountPesewas: query.amountPesewas }),
    ...(query.status === undefined ? {} : { status: query.status }),
    ...(conditions.length === 0 ? {} : { AND: conditions }),
  };
}

function customerMatching(needle: string): Prisma.CustomerWhereInput {
  return {
    OR: [{ name: { contains: needle, mode: "insensitive" } }, { email: { contains: needle, mode: "insensitive" } }],
  };
}

function toUnpaidInvoice(row: InvoiceRow): UnpaidInvoice {
  return {
    id: row.id,
    number: row.number,
    customerName: row.customer.name,
    customerEmail: row.customer.email,
    description: row.description,
    amountPesewas: row.amountPesewas,
    amountPaidPesewas: row.amountPaidPesewas,
    issuedAt: row.issuedAt,
    // A DATE column comes back as midnight UTC.
    dueDate: row.dueDate === null ? null : isoDay(row.dueDate),
  };
}

function toFoundPayment(row: PaymentRow): FoundPayment {
  return {
    id: row.id,
    reference: row.reference,
    status: row.status,
    amountPesewas: row.amountPesewas,
    feesPesewas: row.feesPesewas,
    channel: row.channel,
    customerName: row.customer?.name ?? null,
    payerEmail: row.payerEmail,
    invoiceNumber: row.invoice?.number ?? null,
    paidAt: row.paidAt,
    createdAt: row.createdAt,
  };
}
