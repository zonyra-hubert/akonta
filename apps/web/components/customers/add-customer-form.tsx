"use client";

import { useActionState } from "react";
import { addCustomerAction, type AddCustomerState } from "@/app/dashboard/customers/actions";
import { Field } from "@/components/ui/field";
import { FormError } from "@/components/ui/form-error";
import { SubmitButton } from "@/components/ui/submit-button";

const initialState: AddCustomerState = {};

/** Adds a customer and stays put, ready for the next one. */
export function AddCustomerForm() {
  const [state, formAction] = useActionState(addCustomerAction, initialState);
  return (
    <form
      action={formAction}
      className="flex flex-col gap-4 rounded-xl border border-stone-200 bg-white p-6"
      noValidate
    >
      <FormError message={state.formError} />
      {state.added && (
        <p role="status" className="text-sm text-emerald-800">
          {state.added} was added.
        </p>
      )}
      <Field
        name="name"
        label="Name"
        autoComplete="off"
        required
        maxLength={120}
        defaultValue={state.values?.name}
        errors={state.fieldErrors?.name}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          name="email"
          label="Email (optional)"
          type="email"
          autoComplete="off"
          hint="Paystack sends payment receipts here."
          defaultValue={state.values?.email}
          errors={state.fieldErrors?.email}
        />
        <Field
          name="phone"
          label="Phone (optional)"
          type="tel"
          autoComplete="off"
          placeholder="024 123 4567"
          defaultValue={state.values?.phone}
          errors={state.fieldErrors?.phone}
        />
      </div>
      <SubmitButton pendingLabel="Adding…">Add customer</SubmitButton>
    </form>
  );
}
