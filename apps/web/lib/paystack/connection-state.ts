import { ApiError, type PaystackConnection, type UserApi } from "@/lib/api/client";

export type PaystackCardState =
  | { readonly status: "connected"; readonly connection: PaystackConnection }
  | { readonly status: "disconnected" }
  /** The API could not be reached, so we cannot tell. */
  | { readonly status: "unknown" };

/**
 * Loads what the dashboard's Paystack card should show. An unreachable or failing API
 * degrades to "unknown" so the rest of the dashboard still renders.
 */
export async function loadPaystackCardState(api: Pick<UserApi, "getPaystackConnection">): Promise<PaystackCardState> {
  try {
    const connection = await api.getPaystackConnection();
    return connection ? { status: "connected", connection } : { status: "disconnected" };
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    console.error(`Could not load the Paystack connection: ${error.code} ${error.message}`);
    return { status: "unknown" };
  }
}
