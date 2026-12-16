import { SetupChecklist } from "@/components/dashboard/setup-checklist";
import { getApiClient } from "@/lib/api/client";
import type { AppUser } from "@/lib/auth/users";
import type { BusinessSummary } from "@/lib/business/summary";
import { loadPaystackCardState } from "@/lib/paystack/connection-state";
import { PaystackCard } from "./paystack-card";

/** Server Component: asks the API about the Paystack connection, then shows what to do next. */
export async function PaystackSection({ user, business }: { user: AppUser; business: BusinessSummary }) {
  const state = await loadPaystackCardState(getApiClient().forUser(user.id));
  return (
    <>
      {state.status === "disconnected" && <SetupChecklist business={business} />}
      <PaystackCard state={state} ownerEmail={user.email} />
    </>
  );
}
