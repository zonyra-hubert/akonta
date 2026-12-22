import type { InvoiceStatus, PaymentStatus } from "@akonta/db";
import type { DateRange } from "@akonta/ledger";

/**
 * Everything the agent's tools can read, and nothing they could write with. A port, so the tools
 * are tested against an in-memory version and run against PostgreSQL in production.
 *
 * Every method takes the business id first and must never return another business's records:
 * the agent answers for one tenant at a time.
 */
export interface AgentDataSource {
  /**
   * Net revenue in pesewas posted to the ledger for entries that occurred in the half-open range:
   * credits to revenue accounts less debits. Negative when refunds outweigh sales.
   */
  revenue(businessId: string, range: DateRange): Promise<number>;

  /** Issued invoices that are still owed something, most urgent first. */
  listUnpaidInvoices(businessId: string, query: UnpaidInvoiceQuery): Promise<UnpaidInvoicePage>;

  /** Payments matching every filter given, newest first. */
  findPayments(businessId: string, query: PaymentQuery): Promise<PaymentPage>;

  /**
   * Customers whose name or email contains `search`, ignoring case, in name order. How write
   * tools turn "invoice Ama" into one customer, or find that it could be several.
   */
  findCustomers(businessId: string, query: CustomerQuery): Promise<CustomerPage>;

  /** The invoice with exactly this number ("INV-0002"), in any status, or null. */
  findInvoice(businessId: string, number: string): Promise<InvoiceSummary | null>;
}

export interface UnpaidInvoiceQuery {
  /** Case-insensitive part of the customer's name or email. */
  readonly customer?: string;
  /** Only invoices due strictly before this calendar date ("2026-12-18"), i.e. overdue on it. */
  readonly dueBefore?: string;
  /** Most invoices to return. Totals still cover every match. */
  readonly limit: number;
}

/** An OPEN invoice with money still owed on it. */
export interface UnpaidInvoice {
  readonly id: string;
  /** e.g. "INV-0007". */
  readonly number: string;
  readonly customerName: string;
  readonly customerEmail: string | null;
  readonly description: string | null;
  readonly amountPesewas: number;
  readonly amountPaidPesewas: number;
  readonly issuedAt: Date | null;
  /** A calendar date ("2026-12-31"), or null when the invoice has no due date. */
  readonly dueDate: string | null;
}

export interface UnpaidInvoicePage {
  readonly invoices: readonly UnpaidInvoice[];
  /** How many invoices match, which can be more than were returned. */
  readonly totalCount: number;
  /** What is still owed across every match, not only the ones returned. */
  readonly totalDuePesewas: number;
}

export interface PaymentQuery {
  /** Exact Paystack transaction reference. */
  readonly reference?: string;
  /** Case-insensitive part of the payer's customer name or email. */
  readonly payer?: string;
  /** Exact amount charged, in pesewas. */
  readonly amountPesewas?: number;
  readonly status?: PaymentStatus;
  /** When it was paid, or started if it never was; half-open. */
  readonly range?: DateRange;
  /** Most payments to return. The count still covers every match. */
  readonly limit: number;
}

/** A Paystack payment as the agent reports it. */
export interface FoundPayment {
  readonly id: string;
  readonly reference: string;
  readonly status: PaymentStatus;
  readonly amountPesewas: number;
  readonly feesPesewas: number;
  /** Paystack channel, e.g. "mobile_money"; null until the payer picked one. */
  readonly channel: string | null;
  readonly customerName: string | null;
  readonly payerEmail: string | null;
  /** The invoice it pays, if any. */
  readonly invoiceNumber: string | null;
  readonly paidAt: Date | null;
  readonly createdAt: Date;
}

export interface PaymentPage {
  readonly payments: readonly FoundPayment[];
  /** How many payments match, which can be more than were returned. */
  readonly totalCount: number;
}

export interface CustomerQuery {
  /** Case-insensitive part of the customer's name or email. */
  readonly search: string;
  /** Most customers to return. The count still covers every match. */
  readonly limit: number;
}

/** A customer, as a write tool needs to name and address them. */
export interface CustomerMatch {
  readonly id: string;
  readonly name: string;
  readonly email: string | null;
}

export interface CustomerPage {
  readonly customers: readonly CustomerMatch[];
  /** How many customers match, which can be more than were returned. */
  readonly totalCount: number;
}

/** One invoice in any status, as a write tool needs to decide whether to act on it. */
export interface InvoiceSummary {
  readonly id: string;
  readonly number: string;
  readonly status: InvoiceStatus;
  readonly customerName: string;
  readonly customerEmail: string | null;
  readonly amountPesewas: number;
  readonly amountPaidPesewas: number;
  /** A calendar date ("2026-12-31"), or null when the invoice has no due date. */
  readonly dueDate: string | null;
}
