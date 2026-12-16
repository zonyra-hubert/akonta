import { getPrisma } from "@akonta/db";
import { listRecentPayments } from "@/lib/payments/recent-payments";
import { PaymentsList } from "./payments-list";

/** Server Component: reads the latest payments and renders the list. */
export async function RecentPaymentsSection({ businessId, now }: { businessId: string; now: Date }) {
  return <PaymentsList payments={await listRecentPayments(getPrisma(), businessId)} now={now} />;
}
