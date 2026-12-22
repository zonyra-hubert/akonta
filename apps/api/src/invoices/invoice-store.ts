import { InvoiceStatus, PaymentStatus, type PrismaClient } from "@akonta/db";
import type { InMemoryCustomerStore } from "../customers/customer-store.js";
import { formatInvoiceNumber } from "./invoice-number.js";

export interface NewInvoice {
  readonly businessId: string;
  readonly customerId: string;
  readonly amountPesewas: number;
  readonly currency: string;
  readonly description: string | null;
  /** A calendar date, as midnight UTC. */
  readonly dueDate: Date | null;
  readonly issuedAt: Date;
}

export interface StoredInvoice extends NewInvoice {
  readonly id: string;
  /** e.g. "INV-0001". */
  readonly number: string;
  readonly status: InvoiceStatus;
  readonly amountPaidPesewas: number;
}

/** An open Paystack checkout for an invoice, as the owner shares it. */
export interface PaymentLink {
  readonly paymentId: string;
  readonly reference: string;
  readonly amountPesewas: number;
  readonly payerEmail: string;
  readonly checkoutUrl: string;
}

export interface NewPaymentLink extends Omit<PaymentLink, "paymentId"> {
  readonly businessId: string;
  readonly invoiceId: string;
  readonly customerId: string;
  readonly currency: string;
}

/** What it takes to decide whether, and how, an invoice can be paid. */
export interface InvoiceForPayment {
  readonly id: string;
  readonly number: string;
  readonly status: InvoiceStatus;
  readonly customerId: string;
  readonly customerName: string;
  readonly customerEmail: string | null;
  readonly amountPesewas: number;
  readonly amountPaidPesewas: number;
  readonly currency: string;
  /** A calendar date, as midnight UTC. */
  readonly dueDate: Date | null;
  /** The link already out there, if the invoice has one that has not been paid. */
  readonly openLink: PaymentLink | null;
}

/** Persistence for invoices. A port, so the services can be tested without Postgres. */
export interface InvoiceStore {
  /**
   * Stores an OPEN invoice under the business's next number. Numbers are unique and gapless per
   * business, however many invoices are created at once. Resolves null, using up no number, when
   * the customer is not one of the business's.
   */
  create(invoice: NewInvoice): Promise<StoredInvoice | null>;
  findForPayment(businessId: string, invoiceId: string): Promise<InvoiceForPayment | null>;
  /**
   * Records a checkout as the invoice's payment link, unless it has an unpaid one already: then
   * that one is returned, so an invoice never has two links a customer could pay. Resolves null
   * when the invoice is not OPEN (any more).
   */
  savePaymentLink(link: NewPaymentLink): Promise<PaymentLink | null>;
}

/** An unpaid payment someone can still complete. */
const openLinkFilter = { status: PaymentStatus.PENDING, checkoutUrl: { not: null } } as const;

const linkColumns = {
  id: true,
  reference: true,
  amountPesewas: true,
  payerEmail: true,
  checkoutUrl: true,
} as const;

interface LinkRow {
  readonly id: string;
  readonly reference: string;
  readonly amountPesewas: number;
  readonly payerEmail: string | null;
  readonly checkoutUrl: string | null;
}

function toPaymentLink({ id, payerEmail, checkoutUrl, ...row }: LinkRow): PaymentLink {
  if (!payerEmail || !checkoutUrl) throw new Error(`Payment ${id} has no payer email or checkout URL.`);
  return { ...row, paymentId: id, payerEmail, checkoutUrl };
}

export class PrismaInvoiceStore implements InvoiceStore {
  constructor(private readonly db: PrismaClient) {}

  create(invoice: NewInvoice): Promise<StoredInvoice | null> {
    return this.db.$transaction(async (tx) => {
      // The foreign key only proves the customer exists; this proves whose it is.
      const customer = await tx.customer.findFirst({
        where: { id: invoice.customerId, businessId: invoice.businessId },
        select: { id: true },
      });
      if (!customer) return null;

      // The increment locks the business row until commit, so concurrent invoices queue here for
      // their number, and one that fails to insert rolls its number back.
      const { lastInvoiceNumber } = await tx.business.update({
        where: { id: invoice.businessId },
        data: { lastInvoiceNumber: { increment: 1 } },
        select: { lastInvoiceNumber: true },
      });
      const row = await tx.invoice.create({
        data: { ...invoice, number: formatInvoiceNumber(lastInvoiceNumber), status: InvoiceStatus.OPEN },
        select: { id: true, number: true, status: true, amountPaidPesewas: true },
      });
      return { ...invoice, ...row };
    });
  }

  async findForPayment(businessId: string, invoiceId: string): Promise<InvoiceForPayment | null> {
    const row = await this.db.invoice.findFirst({
      where: { id: invoiceId, businessId },
      select: {
        id: true,
        number: true,
        status: true,
        customerId: true,
        amountPesewas: true,
        amountPaidPesewas: true,
        currency: true,
        dueDate: true,
        customer: { select: { name: true, email: true } },
        payments: { where: openLinkFilter, take: 1, select: linkColumns },
      },
    });
    if (!row) return null;
    const { customer, payments, ...invoice } = row;
    return {
      ...invoice,
      customerName: customer.name,
      customerEmail: customer.email,
      openLink: payments[0] ? toPaymentLink(payments[0]) : null,
    };
  }

  savePaymentLink({ businessId, invoiceId, ...link }: NewPaymentLink): Promise<PaymentLink | null> {
    return this.db.$transaction(async (tx) => {
      // Lock the invoice: two requests that both opened a checkout take turns here, and the
      // second finds the first one's link instead of adding another.
      const [invoice] = await tx.$queryRaw<{ status: InvoiceStatus }[]>`
        SELECT status::text AS status FROM invoices
        WHERE id = ${invoiceId} AND business_id = ${businessId}
        FOR UPDATE`;
      if (invoice?.status !== InvoiceStatus.OPEN) return null;

      const existing = await tx.payment.findFirst({
        where: { businessId, invoiceId, ...openLinkFilter },
        select: linkColumns,
      });
      const row =
        existing ??
        (await tx.payment.create({
          data: { ...link, businessId, invoiceId, status: PaymentStatus.PENDING },
          select: linkColumns,
        }));
      return toPaymentLink(row);
    });
  }
}

/** Array-backed store for unit tests. */
export class InMemoryInvoiceStore implements InvoiceStore {
  readonly rows: StoredInvoice[] = [];
  /** Unpaid links, by invoice id. */
  readonly links = new Map<string, PaymentLink>();

  constructor(private readonly customers: InMemoryCustomerStore) {}

  async create(invoice: NewInvoice): Promise<StoredInvoice | null> {
    const customer = this.customers.rows.find(
      (row) => row.id === invoice.customerId && row.businessId === invoice.businessId,
    );
    if (!customer) return null;

    const sequence = this.rows.filter((row) => row.businessId === invoice.businessId).length + 1;
    const row: StoredInvoice = {
      ...invoice,
      id: `inv_${this.rows.length + 1}`,
      number: formatInvoiceNumber(sequence),
      status: InvoiceStatus.OPEN,
      amountPaidPesewas: 0,
    };
    this.rows.push(row);
    return row;
  }
  async findForPayment(businessId: string, invoiceId: string): Promise<InvoiceForPayment | null> {
    const row = this.invoiceAt(businessId, invoiceId);
    if (!row) return null;
    const customer = this.customers.rows.find(({ id }) => id === row.customerId);
    return {
      ...row,
      customerName: customer?.name ?? "",
      customerEmail: customer?.email ?? null,
      openLink: this.links.get(invoiceId) ?? null,
    };
  }

  async savePaymentLink(link: NewPaymentLink): Promise<PaymentLink | null> {
    const invoice = this.invoiceAt(link.businessId, link.invoiceId);
    if (invoice?.status !== InvoiceStatus.OPEN) return null;
    const existing = this.links.get(link.invoiceId);
    if (existing) return existing;
    const { reference, amountPesewas, payerEmail, checkoutUrl } = link;
    const saved = { paymentId: `pay_${this.links.size + 1}`, reference, amountPesewas, payerEmail, checkoutUrl };
    this.links.set(link.invoiceId, saved);
    return saved;
  }

  private invoiceAt(businessId: string, invoiceId: string): StoredInvoice | undefined {
    return this.rows.find((row) => row.id === invoiceId && row.businessId === businessId);
  }
}
