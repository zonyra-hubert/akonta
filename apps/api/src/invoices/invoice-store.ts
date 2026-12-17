import { InvoiceStatus, type PrismaClient } from "@akonta/db";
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

/** Persistence for invoices. A port, so the services can be tested without Postgres. */
export interface InvoiceStore {
  /**
   * Stores an OPEN invoice under the business's next number. Numbers are unique and gapless per
   * business, however many invoices are created at once. Resolves null, using up no number, when
   * the customer is not one of the business's.
   */
  create(invoice: NewInvoice): Promise<StoredInvoice | null>;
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
}

/** Array-backed store for unit tests. */
export class InMemoryInvoiceStore implements InvoiceStore {
  readonly rows: StoredInvoice[] = [];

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
}
