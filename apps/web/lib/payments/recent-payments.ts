import type { PaymentStatus, Prisma, PrismaClient } from "@akonta/db";
import { channelName } from "./channel";

/** How many payments the dashboard lists. */
export const RECENT_PAYMENTS_LIMIT = 8;

/** A payment as the dashboard shows it. */
export interface RecentPayment {
  readonly id: string;
  readonly reference: string;
  readonly status: PaymentStatus;
  readonly amountPesewas: number;
  /** Customer name, or the email Paystack collected from; null when neither is known. */
  readonly payer: string | null;
  /** e.g. "Mobile money"; null until the payer has picked one. */
  readonly channel: string | null;
  /** When it was paid, or started if it has not been. */
  readonly at: Date;
}

const paymentSelect = {
  id: true,
  reference: true,
  status: true,
  amountPesewas: true,
  channel: true,
  payerEmail: true,
  paidAt: true,
  createdAt: true,
  customer: { select: { name: true } },
} as const satisfies Prisma.PaymentSelect;

export type PaymentRow = Prisma.PaymentGetPayload<{ select: typeof paymentSelect }>;

/** The business's latest payments of any status, newest first. */
export async function listRecentPayments(
  db: PrismaClient,
  businessId: string,
  limit: number = RECENT_PAYMENTS_LIMIT,
): Promise<RecentPayment[]> {
  const rows = await db.payment.findMany({
    where: { businessId },
    // The id breaks ties, so payments created in the same millisecond keep a stable order.
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit,
    select: paymentSelect,
  });
  return rows.map(toRecentPayment);
}

export function toRecentPayment(row: PaymentRow): RecentPayment {
  return {
    id: row.id,
    reference: row.reference,
    status: row.status,
    amountPesewas: row.amountPesewas,
    payer: row.customer?.name ?? row.payerEmail,
    channel: row.channel ? channelName(row.channel) : null,
    at: row.paidAt ?? row.createdAt,
  };
}
