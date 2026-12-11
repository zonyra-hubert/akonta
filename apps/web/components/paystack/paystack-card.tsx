import { disconnectPaystackAction } from "@/app/dashboard/paystack-actions";
import type { PaystackCardState } from "@/lib/paystack/connection-state";
import { ConnectPaystackForm } from "./connect-paystack-form";
import { TestPaymentForm } from "./test-payment-form";

const dateFormat = new Intl.DateTimeFormat("en-GH", { dateStyle: "medium", timeStyle: "short" });

/** Connect Paystack, or, once connected, show the key and try a test payment. */
export function PaystackCard({ state, ownerEmail }: { state: PaystackCardState; ownerEmail: string }) {
  return (
    <section aria-labelledby="paystack-heading" className="rounded-xl border border-stone-200 bg-white p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="paystack-heading" className="text-lg font-semibold">
            Paystack
          </h2>
          <p className="mt-1 text-stone-600">
            {state.status === "connected"
              ? "Connected in test mode. Payments use Paystack's test cards and mobile money numbers."
              : "Connect your Paystack test keys to start taking payments. Live keys come later."}
          </p>
        </div>
        {state.status === "connected" && (
          <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold uppercase tracking-wide text-amber-800">
            Test mode
          </span>
        )}
      </div>

      <div className="mt-5">
        {state.status === "unknown" && (
          <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            We could not reach the Akonta API to check your Paystack connection. Make sure it is running, then
            refresh.
          </p>
        )}
        {state.status === "disconnected" && <ConnectPaystackForm />}
        {state.status === "connected" && (
          <div className="flex flex-col gap-6">
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-stone-500">Secret key</dt>
                <dd className="font-mono">sk_test_…{state.connection.secretKeyLast4}</dd>
              </div>
              <div>
                <dt className="text-stone-500">Connected</dt>
                <dd>{dateFormat.format(state.connection.connectedAt)}</dd>
              </div>
            </dl>

            <div className="border-t border-stone-100 pt-5">
              <h3 className="font-medium">Confirm payments with webhooks</h3>
              <p className="mb-3 mt-1 text-sm text-stone-600">
                In Paystack, open Settings → API Keys &amp; Webhooks and paste this as your{" "}
                <strong className="font-medium text-stone-800">Test Webhook URL</strong>. Paystack then tells Akonta
                the moment a payment succeeds, and only events signed with your key are accepted.
              </p>
              <label htmlFor="paystack-webhook-url" className="sr-only">
                Webhook URL
              </label>
              <input
                id="paystack-webhook-url"
                readOnly
                value={state.connection.webhookUrl}
                className="w-full rounded-lg border border-stone-300 bg-stone-50 px-3 py-2 font-mono text-sm text-stone-800 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div className="border-t border-stone-100 pt-5">
              <h3 className="font-medium">Try a test payment</h3>
              <p className="mb-4 mt-1 text-sm text-stone-600">
                Opens Paystack checkout. Nothing is charged in test mode.
              </p>
              <TestPaymentForm defaultEmail={ownerEmail} />
            </div>

            <form action={disconnectPaystackAction}>
              <button
                type="submit"
                className="text-sm font-medium text-red-700 underline-offset-2 hover:underline"
              >
                Disconnect Paystack
              </button>
            </form>
          </div>
        )}
      </div>
    </section>
  );
}
