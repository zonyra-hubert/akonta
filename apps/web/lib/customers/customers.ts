import { InvoiceStatus, type PrismaClient } from "@akonta/db";
import { sumPesewas } from "@akonta/ledger";

/** A customer as the customers page lists them. */
export interface CustomerListItem {
  readonly id: string;
  readonly name: string;
  readonly email: string | null;
  readonly phone: string | null;
  /** What they still owe on open invoices. */
  readonly owedPesewas: number;
}

/** The business's customers by name, each with what they still owe. */
export async function listCustomers(db: PrismaClient, businessId: string): Promise<CustomerListItem[]> {
  const rows = await db.customer.findMany({
    where: { businessId },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      invoices: {
        where: { status: InvoiceStatus.OPEN },
        select: { amountPesewas: true, amountPaidPesewas: true },
      },
    },
  });
  return rows.map(({ invoices, ...customer }) => ({
    ...customer,
    owedPesewas: sumPesewas(invoices.map((invoice) => invoice.amountPesewas - invoice.amountPaidPesewas)),
  }));
}

/** Just enough to pick a customer from a list. */
export function listCustomerChoices(
  db: PrismaClient,
  businessId: string,
): Promise<{ id: string; name: string }[]> {
  return db.customer.findMany({
    where: { businessId },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: { id: true, name: true },
  });
}
