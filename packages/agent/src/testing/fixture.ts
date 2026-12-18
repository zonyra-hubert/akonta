import { InvoiceStatus, PaymentStatus } from "@akonta/db";

/**
 * One set of books, described in domain terms, that every AgentDataSource is tested against. The
 * in-memory source holds it as-is; the Prisma source writes it as real rows and ledger entries.
 *
 * Business "b" deliberately shares a customer name and a payment reference with "a", so a query
 * that forgets its business filter fails loudly.
 */

/** The moment the fixture is read at: a Friday afternoon in Accra. */
export const FIXTURE_NOW = new Date("2026-12-18T14:30:00.000Z");

export const BUSINESS_A = "fixture-business-a";
export const BUSINESS_B = "fixture-business-b";

export interface FixtureCustomer {
  readonly key: string;
  readonly businessId: string;
  readonly name: string;
  readonly email: string | null;
}

export interface FixtureInvoice {
  readonly businessId: string;
  readonly number: string;
  readonly customer: string;
  readonly status: InvoiceStatus;
  readonly description: string | null;
  readonly amountPesewas: number;
  readonly amountPaidPesewas: number;
  readonly issuedAt: Date | null;
  readonly dueDate: string | null;
  readonly paidAt: Date | null;
}

export interface FixturePayment {
  readonly businessId: string;
  readonly reference: string;
  readonly status: PaymentStatus;
  readonly amountPesewas: number;
  readonly feesPesewas: number;
  readonly channel: string | null;
  readonly customer: string | null;
  readonly payerEmail: string | null;
  readonly invoiceNumber: string | null;
  readonly paidAt: Date | null;
  readonly createdAt: Date;
}

/** Money in or out of revenue: positive for a sale, negative for a refund. */
export interface FixtureRevenue {
  readonly businessId: string;
  readonly occurredAt: Date;
  readonly pesewas: number;
  readonly description: string;
}

export interface Fixture {
  readonly customers: readonly FixtureCustomer[];
  readonly invoices: readonly FixtureInvoice[];
  readonly payments: readonly FixturePayment[];
  readonly revenue: readonly FixtureRevenue[];
}

const at = (iso: string) => new Date(iso);

export const FIXTURE: Fixture = {
  customers: [
    { key: "ama", businessId: BUSINESS_A, name: "Ama Mensah", email: "ama@example.com" },
    { key: "kofi", businessId: BUSINESS_A, name: "Kofi Boateng", email: "kofi@example.com" },
    { key: "esi", businessId: BUSINESS_A, name: "Esi Owusu", email: null },
    { key: "ama-b", businessId: BUSINESS_B, name: "Ama Mensah", email: "ama@example.com" },
  ],
  invoices: [
    {
      businessId: BUSINESS_A,
      number: "INV-0001",
      customer: "ama",
      status: InvoiceStatus.OPEN,
      description: "Catering, office party",
      amountPesewas: 50_000,
      amountPaidPesewas: 0,
      issuedAt: at("2026-12-01T09:00:00.000Z"),
      dueDate: "2026-12-10",
      paidAt: null,
    },
    {
      businessId: BUSINESS_A,
      number: "INV-0002",
      customer: "kofi",
      status: InvoiceStatus.OPEN,
      description: null,
      amountPesewas: 30_000,
      amountPaidPesewas: 10_000,
      issuedAt: at("2026-12-05T09:00:00.000Z"),
      dueDate: "2026-12-25",
      paidAt: null,
    },
    {
      businessId: BUSINESS_A,
      number: "INV-0003",
      customer: "esi",
      status: InvoiceStatus.OPEN,
      description: "Kente cloth",
      amountPesewas: 12_000,
      amountPaidPesewas: 0,
      issuedAt: at("2026-12-12T09:00:00.000Z"),
      dueDate: null,
      paidAt: null,
    },
    {
      businessId: BUSINESS_A,
      number: "INV-0004",
      customer: "ama",
      status: InvoiceStatus.PAID,
      description: null,
      amountPesewas: 20_000,
      amountPaidPesewas: 20_000,
      issuedAt: at("2026-12-10T09:00:00.000Z"),
      dueDate: "2026-12-20",
      paidAt: at("2026-12-15T10:00:00.000Z"),
    },
    {
      businessId: BUSINESS_A,
      number: "INV-0005",
      customer: "kofi",
      status: InvoiceStatus.DRAFT,
      description: null,
      amountPesewas: 5_000,
      amountPaidPesewas: 0,
      issuedAt: null,
      dueDate: null,
      paidAt: null,
    },
    {
      businessId: BUSINESS_A,
      number: "INV-0006",
      customer: "esi",
      status: InvoiceStatus.VOID,
      description: null,
      amountPesewas: 8_000,
      amountPaidPesewas: 0,
      issuedAt: at("2026-12-03T09:00:00.000Z"),
      dueDate: "2026-12-04",
      paidAt: null,
    },
    {
      // Paid in full but still OPEN: owed nothing, so not unpaid.
      businessId: BUSINESS_A,
      number: "INV-0007",
      customer: "kofi",
      status: InvoiceStatus.OPEN,
      description: null,
      amountPesewas: 15_000,
      amountPaidPesewas: 15_000,
      issuedAt: at("2026-12-06T09:00:00.000Z"),
      dueDate: "2026-12-08",
      paidAt: null,
    },
    {
      businessId: BUSINESS_B,
      number: "INV-0001",
      customer: "ama-b",
      status: InvoiceStatus.OPEN,
      description: null,
      amountPesewas: 99_900,
      amountPaidPesewas: 0,
      issuedAt: at("2026-12-01T09:00:00.000Z"),
      dueDate: "2026-12-02",
      paidAt: null,
    },
  ],
  payments: [
    {
      businessId: BUSINESS_A,
      reference: "AKN-1001",
      status: PaymentStatus.SUCCESS,
      amountPesewas: 20_000,
      feesPesewas: 390,
      channel: "card",
      customer: "ama",
      payerEmail: "ama@example.com",
      invoiceNumber: "INV-0004",
      paidAt: at("2026-12-15T10:00:00.000Z"),
      createdAt: at("2026-12-15T09:58:00.000Z"),
    },
    {
      businessId: BUSINESS_A,
      reference: "AKN-1002",
      status: PaymentStatus.SUCCESS,
      amountPesewas: 10_000,
      feesPesewas: 195,
      channel: "mobile_money",
      customer: "kofi",
      payerEmail: "kofi@example.com",
      invoiceNumber: "INV-0002",
      paidAt: at("2026-12-17T08:00:00.000Z"),
      createdAt: at("2026-12-17T07:59:00.000Z"),
    },
    {
      businessId: BUSINESS_A,
      reference: "AKN-1003",
      status: PaymentStatus.PENDING,
      amountPesewas: 12_000,
      feesPesewas: 0,
      channel: null,
      customer: "esi",
      payerEmail: "esi.owusu@example.com",
      invoiceNumber: "INV-0003",
      paidAt: null,
      createdAt: at("2026-12-18T09:00:00.000Z"),
    },
    {
      businessId: BUSINESS_A,
      reference: "AKN-1004",
      status: PaymentStatus.FAILED,
      amountPesewas: 5_000,
      feesPesewas: 0,
      channel: "card",
      customer: null,
      payerEmail: "walkin@example.com",
      invoiceNumber: null,
      paidAt: null,
      createdAt: at("2026-12-02T12:00:00.000Z"),
    },
    {
      businessId: BUSINESS_A,
      reference: "AKN-1005",
      status: PaymentStatus.SUCCESS,
      amountPesewas: 10_000,
      feesPesewas: 195,
      channel: "mobile_money",
      customer: null,
      payerEmail: "walkin@example.com",
      invoiceNumber: null,
      paidAt: at("2026-11-28T16:00:00.000Z"),
      createdAt: at("2026-11-28T15:55:00.000Z"),
    },
    {
      businessId: BUSINESS_B,
      reference: "AKN-1001",
      status: PaymentStatus.SUCCESS,
      amountPesewas: 77_700,
      feesPesewas: 0,
      channel: "card",
      customer: "ama-b",
      payerEmail: "ama@example.com",
      invoiceNumber: null,
      paidAt: at("2026-12-18T10:00:00.000Z"),
      createdAt: at("2026-12-18T09:59:00.000Z"),
    },
  ],
  revenue: [
    { businessId: BUSINESS_A, occurredAt: at("2026-11-28T16:00:00.000Z"), pesewas: 10_000, description: "AKN-1005" },
    { businessId: BUSINESS_A, occurredAt: at("2026-12-15T10:00:00.000Z"), pesewas: 20_000, description: "AKN-1001" },
    { businessId: BUSINESS_A, occurredAt: at("2026-12-17T08:00:00.000Z"), pesewas: 10_000, description: "AKN-1002" },
    { businessId: BUSINESS_A, occurredAt: at("2026-12-18T11:00:00.000Z"), pesewas: 5_000, description: "Cash sale" },
    { businessId: BUSINESS_A, occurredAt: at("2026-12-18T12:00:00.000Z"), pesewas: -2_000, description: "Refund" },
    { businessId: BUSINESS_B, occurredAt: at("2026-12-18T10:00:00.000Z"), pesewas: 77_700, description: "AKN-1001" },
  ],
};
