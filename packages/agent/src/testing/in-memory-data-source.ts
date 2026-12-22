import { InvoiceStatus } from "@akonta/db";
import type { DateRange } from "@akonta/ledger";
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
} from "../data-source.js";
import type { Fixture, FixtureCustomer, FixtureInvoice, FixturePayment } from "./fixture.js";

/**
 * An {@link AgentDataSource} over a fixture held in memory, for unit tests. It must answer exactly
 * as the Prisma source does; the shared contract suite checks both.
 */
export class InMemoryAgentDataSource implements AgentDataSource {
  readonly calls: { method: keyof AgentDataSource; businessId: string }[] = [];

  constructor(private readonly fixture: Fixture) {}

  async revenue(businessId: string, range: DateRange): Promise<number> {
    this.calls.push({ method: "revenue", businessId });
    return this.fixture.revenue
      .filter((entry) => entry.businessId === businessId && isWithin(entry.occurredAt, range))
      .reduce((total, entry) => total + entry.pesewas, 0);
  }

  async listUnpaidInvoices(businessId: string, query: UnpaidInvoiceQuery): Promise<UnpaidInvoicePage> {
    this.calls.push({ method: "listUnpaidInvoices", businessId });
    const matches = this.fixture.invoices
      .filter(
        (invoice) =>
          invoice.businessId === businessId &&
          invoice.status === InvoiceStatus.OPEN &&
          invoice.amountPaidPesewas < invoice.amountPesewas &&
          (query.dueBefore === undefined || (invoice.dueDate !== null && invoice.dueDate < query.dueBefore)) &&
          (query.customer === undefined || this.customerMatches(invoice.customer, query.customer)),
      )
      .sort(byDueDateThenNumber);
    return {
      invoices: matches.slice(0, query.limit).map((invoice) => this.toUnpaidInvoice(invoice)),
      totalCount: matches.length,
      totalDuePesewas: matches.reduce((total, i) => total + i.amountPesewas - i.amountPaidPesewas, 0),
    };
  }

  async findPayments(businessId: string, query: PaymentQuery): Promise<PaymentPage> {
    this.calls.push({ method: "findPayments", businessId });
    const { range } = query;
    const matches = this.fixture.payments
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
    this.calls.push({ method: "findCustomers", businessId });
    const matches = this.fixture.customers
      .filter((customer) => customer.businessId === businessId && this.customerMatches(customer.key, query.search))
      .sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
    return {
      customers: matches.slice(0, query.limit).map(({ key, name, email }) => ({ id: key, name, email })),
      totalCount: matches.length,
    };
  }

  async findInvoice(businessId: string, number: string): Promise<InvoiceSummary | null> {
    this.calls.push({ method: "findInvoice", businessId });
    const invoice = this.fixture.invoices.find((row) => row.businessId === businessId && row.number === number);
    if (!invoice) return null;
    const customer = this.customer(invoice.customer);
    return {
      id: `${invoice.businessId}:${invoice.number}`,
      number: invoice.number,
      status: invoice.status,
      customerName: customer.name,
      customerEmail: customer.email,
      amountPesewas: invoice.amountPesewas,
      amountPaidPesewas: invoice.amountPaidPesewas,
      dueDate: invoice.dueDate,
    };
  }

  private customer(key: string): FixtureCustomer {
    const customer = this.fixture.customers.find((candidate) => candidate.key === key);
    if (!customer) throw new Error(`Fixture has no customer "${key}"`);
    return customer;
  }

  private customerMatches(key: string, needle: string): boolean {
    const { name, email } = this.customer(key);
    return contains(name, needle) || contains(email, needle);
  }

  private payerMatches(payment: FixturePayment, needle: string): boolean {
    return (
      contains(payment.payerEmail, needle) || (payment.customer !== null && this.customerMatches(payment.customer, needle))
    );
  }

  private toUnpaidInvoice(invoice: FixtureInvoice): UnpaidInvoice {
    const customer = this.customer(invoice.customer);
    return {
      id: `${invoice.businessId}:${invoice.number}`,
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

  private toFoundPayment(payment: FixturePayment): FoundPayment {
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

/** Half-open, like the ledger's ranges. */
function isWithin(instant: Date, { from, to }: DateRange): boolean {
  return instant >= from && instant < to;
}

function contains(haystack: string | null, needle: string): boolean {
  return haystack !== null && haystack.toLowerCase().includes(needle.toLowerCase());
}

/** Soonest due first, invoices without a due date last, then oldest issued, then by number. */
function byDueDateThenNumber(a: FixtureInvoice, b: FixtureInvoice): number {
  if (a.dueDate !== b.dueDate) {
    if (a.dueDate === null) return 1;
    if (b.dueDate === null) return -1;
    return a.dueDate < b.dueDate ? -1 : 1;
  }
  const issued = (a.issuedAt?.getTime() ?? 0) - (b.issuedAt?.getTime() ?? 0);
  return issued !== 0 ? issued : a.number.localeCompare(b.number);
}
