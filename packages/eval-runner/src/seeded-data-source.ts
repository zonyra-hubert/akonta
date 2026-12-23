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
} from "@akonta/agent";
import { InvoiceStatus } from "@akonta/db";
import type { DateRange } from "@akonta/ledger";
import type { Books, BooksCustomer, BooksInvoice, BooksPayment } from "./books.js";

/**
 * An {@link AgentDataSource} over books held in memory. It answers exactly as the Prisma source
 * does (same filters, same ordering, totals over every match), so an eval measures the agent and
 * not a difference in the data underneath it.
 *
 * Read-only by construction: it holds the books it was given and has no method that changes them.
 */
export class SeededAgentDataSource implements AgentDataSource {
  private readonly customers: ReadonlyMap<string, BooksCustomer>;

  constructor(private readonly books: Books) {
    this.customers = new Map(books.customers.map((customer) => [customer.key, customer]));
  }

  async revenue(businessId: string, range: DateRange): Promise<number> {
    return this.books.revenue
      .filter((line) => line.businessId === businessId && isWithin(line.occurredAt, range))
      .reduce((total, line) => total + line.pesewas, 0);
  }

  async listUnpaidInvoices(businessId: string, query: UnpaidInvoiceQuery): Promise<UnpaidInvoicePage> {
    const matches = this.books.invoices
      .filter(
        (invoice) =>
          invoice.businessId === businessId &&
          invoice.status === InvoiceStatus.OPEN &&
          invoice.amountPaidPesewas < invoice.amountPesewas &&
          (query.dueBefore === undefined || (invoice.dueDate !== null && invoice.dueDate < query.dueBefore)) &&
          (query.customer === undefined || this.customerMatches(invoice.customer, query.customer)),
      )
      .sort(mostUrgentFirst);
    return {
      invoices: matches.slice(0, query.limit).map((invoice) => this.toUnpaidInvoice(invoice)),
      totalCount: matches.length,
      totalDuePesewas: matches.reduce((total, row) => total + row.amountPesewas - row.amountPaidPesewas, 0),
    };
  }

  async findPayments(businessId: string, query: PaymentQuery): Promise<PaymentPage> {
    const { range } = query;
    const matches = this.books.payments
      .filter(
        (payment) =>
          payment.businessId === businessId &&
          (query.reference === undefined || payment.reference === query.reference) &&
          (query.amountPesewas === undefined || payment.amountPesewas === query.amountPesewas) &&
          (query.status === undefined || payment.status === query.status) &&
          (range === undefined || isWithin(payment.paidAt ?? payment.createdAt, range)) &&
          (query.payer === undefined || this.payerMatches(payment, query.payer)),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return {
      payments: matches.slice(0, query.limit).map((payment) => this.toFoundPayment(payment)),
      totalCount: matches.length,
    };
  }

  async findCustomers(businessId: string, query: CustomerQuery): Promise<CustomerPage> {
    const matches = this.books.customers
      .filter((customer) => customer.businessId === businessId && this.customerMatches(customer.key, query.search))
      .sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
    return {
      customers: matches.slice(0, query.limit).map(({ key, name, email }) => ({ id: key, name, email })),
      totalCount: matches.length,
    };
  }

  async findInvoice(businessId: string, number: string): Promise<InvoiceSummary | null> {
    const invoice = this.books.invoices.find((row) => row.businessId === businessId && row.number === number);
    if (!invoice) return null;
    const customer = this.customer(invoice.customer);
    return {
      id: invoiceId(invoice),
      number: invoice.number,
      status: invoice.status,
      customerName: customer.name,
      customerEmail: customer.email,
      amountPesewas: invoice.amountPesewas,
      amountPaidPesewas: invoice.amountPaidPesewas,
      dueDate: invoice.dueDate,
    };
  }

  /** parseBooks guarantees every reference resolves, so a miss here is a bug, not bad data. */
  private customer(key: string): BooksCustomer {
    const customer = this.customers.get(key);
    if (!customer) throw new Error(`The books have no customer "${key}"`);
    return customer;
  }

  private customerMatches(key: string, needle: string): boolean {
    const { name, email } = this.customer(key);
    return contains(name, needle) || contains(email, needle);
  }

  private payerMatches(payment: BooksPayment, needle: string): boolean {
    return (
      contains(payment.payerEmail, needle) || (payment.customer !== null && this.customerMatches(payment.customer, needle))
    );
  }

  private toUnpaidInvoice(invoice: BooksInvoice): UnpaidInvoice {
    const customer = this.customer(invoice.customer);
    return {
      id: invoiceId(invoice),
      number: invoice.number,
      customerName: customer.name,
      customerEmail: customer.email,
      description: invoice.description,
      amountPesewas: invoice.amountPesewas,
      amountPaidPesewas: invoice.amountPaidPesewas,
      issuedAt: invoice.issuedAt,
      dueDate: invoice.dueDate,
    };
  }

  private toFoundPayment(payment: BooksPayment): FoundPayment {
    return {
      id: `${payment.businessId}:${payment.reference}`,
      reference: payment.reference,
      status: payment.status,
      amountPesewas: payment.amountPesewas,
      feesPesewas: payment.feesPesewas,
      channel: payment.channel,
      customerName: payment.customer === null ? null : this.customer(payment.customer).name,
      payerEmail: payment.payerEmail,
      invoiceNumber: payment.invoiceNumber,
      paidAt: payment.paidAt,
      createdAt: payment.createdAt,
    };
  }
}

function invoiceId(invoice: BooksInvoice): string {
  return `${invoice.businessId}:${invoice.number}`;
}

/** Half-open, like the ledger's ranges. */
function isWithin(instant: Date, { from, to }: DateRange): boolean {
  return instant >= from && instant < to;
}

function contains(haystack: string | null, needle: string): boolean {
  return haystack !== null && haystack.toLowerCase().includes(needle.toLowerCase());
}

/** Soonest due first, invoices without a due date last, then oldest issued, then by number. */
function mostUrgentFirst(a: BooksInvoice, b: BooksInvoice): number {
  if (a.dueDate !== b.dueDate) {
    if (a.dueDate === null) return 1;
    if (b.dueDate === null) return -1;
    return a.dueDate < b.dueDate ? -1 : 1;
  }
  const issued = (a.issuedAt?.getTime() ?? 0) - (b.issuedAt?.getTime() ?? 0);
  return issued !== 0 ? issued : a.number.localeCompare(b.number);
}
