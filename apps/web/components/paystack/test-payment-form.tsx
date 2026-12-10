"use client";

import { useActionState } from "react";
import { startTestPaymentAction, type TestPaymentState } from "@/app/dashboard/paystack-actions";
import { Field } from "@/components/ui/field";
import { FormError } from "@/components/ui/form-error";
import { SubmitButton } from "@/components/ui/submit-button";

const initialState: TestPaymentState = {};

/** Starts a Paystack test checkout; the action redirects to Paystack on success. */
export function TestPaymentForm({ defaultEmail }: { defaultEmail: string }) {
  const [state, formAction] = useActionState(startTestPaymentAction, initialState);
  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
      <FormError message={state.formError} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          name="amount"
          label="Amount (GHS)"
          inputMode="decimal"
          required
          placeholder="1.00"
          defaultValue={state.values?.amount ?? "1.00"}
          errors={state.fieldErrors?.amount}
        />
        <Field
          name="email"
          label="Payer's email"
          type="email"
          autoComplete="email"
          required
          defaultValue={state.values?.email ?? defaultEmail}
          errors={state.fieldErrors?.email}
        />
      </div>
      <SubmitButton pendingLabel="Opening Paystack checkout…">Pay with Paystack (test)</SubmitButton>
    </form>
  );
}
