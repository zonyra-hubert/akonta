"use client";

import { useActionState } from "react";
import { createBusinessAction, type CreateBusinessState } from "@/app/onboarding/actions";
import { Field } from "@/components/ui/field";
import { FormError } from "@/components/ui/form-error";
import { SubmitButton } from "@/components/ui/submit-button";

const initialState: CreateBusinessState = {};

export function BusinessForm() {
  const [state, formAction] = useActionState(createBusinessAction, initialState);
  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
      <FormError message={state.formError} />
      <Field
        name="name"
        label="Business name"
        autoComplete="organization"
        required
        maxLength={80}
        placeholder="e.g. Ama's Kitchen"
        hint="This appears on your invoices and receipts."
        defaultValue={state.values?.name}
        errors={state.fieldErrors?.name}
      />
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-stone-800">Currency</span>
        <p className="rounded-lg border border-stone-200 bg-stone-100 px-3 py-2 text-stone-700">
          Ghana cedi (GHS)
        </p>
        <input type="hidden" name="currency" value="GHS" />
      </div>
      {state.fieldErrors?.currency && (
        <p className="text-sm text-red-600">{state.fieldErrors.currency[0]}</p>
      )}
      <SubmitButton pendingLabel="Setting up your books…">Set up my books</SubmitButton>
    </form>
  );
}
