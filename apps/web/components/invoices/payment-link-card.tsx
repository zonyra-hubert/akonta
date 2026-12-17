"use client";

import { useActionState, useState } from "react";
import { createPaymentLinkAction, type PaymentLinkState } from "@/app/dashboard/invoices/actions";
import { Field } from "@/components/ui/field";
import { FormError } from "@/components/ui/form-error";
import { SubmitButton } from "@/components/ui/submit-button";

const initialState: PaymentLinkState = {};

interface PaymentLinkCardProps {
  readonly invoiceId: string;
  /** The link to share, once there is one. */
  readonly paymentUrl: string | null;
  /** Ask who pays, because the customer has no email on file. */
  readonly needsEmail: boolean;
}

/** Creates the invoice's Paystack link, then shows it ready to send to the customer. */
export function PaymentLinkCard({ invoiceId, paymentUrl, needsEmail }: PaymentLinkCardProps) {
  return (
    <section aria-labelledby="payment-link-heading" className="rounded-xl border border-stone-200 bg-white p-6">
      <h2 id="payment-link-heading" className="text-lg font-semibold">
        Payment link
      </h2>
      <p className="mb-4 mt-1 text-stone-600">
        {paymentUrl
          ? "Send this to your customer. The invoice is marked paid once Paystack confirms the payment."
          : "Create a Paystack link your customer can pay with mobile money or a card."}
      </p>
      {paymentUrl ? (
        <SharePaymentLink url={paymentUrl} />
      ) : (
        <CreatePaymentLinkForm invoiceId={invoiceId} needsEmail={needsEmail} />
      )}
    </section>
  );
}

function CreatePaymentLinkForm({ invoiceId, needsEmail }: { invoiceId: string; needsEmail: boolean }) {
  const [state, formAction] = useActionState(createPaymentLinkAction.bind(null, invoiceId), initialState);
  return (
    <form action={formAction} className="flex flex-col items-start gap-4" noValidate>
      <FormError message={state.formError} />
      {needsEmail && (
        <Field
          name="email"
          label="Customer's email"
          type="email"
          autoComplete="off"
          required
          hint="Paystack sends the receipt here."
          defaultValue={state.values?.email}
          errors={state.fieldErrors?.email}
        />
      )}
      <SubmitButton pendingLabel="Creating link…">Create payment link</SubmitButton>
    </form>
  );
}

function SharePaymentLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      // Clipboard access can be refused; the link is still there to select and copy by hand.
      setCopied(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 sm:flex-row">
      <input
        readOnly
        value={url}
        aria-label="Payment link"
        onFocus={(event) => event.currentTarget.select()}
        className="w-full min-w-0 rounded-lg border border-stone-300 bg-stone-50 px-3 py-2 font-mono text-sm text-stone-800 focus:outline-none focus:ring-2 focus:ring-emerald-600"
      />
      <button
        type="button"
        onClick={copy}
        className="shrink-0 rounded-lg bg-emerald-700 px-4 py-2 font-medium text-white transition hover:bg-emerald-800"
      >
        <span aria-live="polite">{copied ? "Copied" : "Copy link"}</span>
      </button>
    </div>
  );
}
