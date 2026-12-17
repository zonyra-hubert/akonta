"use client";

import { useActionState } from "react";
import { createInvoiceAction, type CreateInvoiceState } from "@/app/dashboard/invoices/actions";
import { Field } from "@/components/ui/field";
import { FormError } from "@/components/ui/form-error";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";

const initialState: CreateInvoiceState = {};

interface NewInvoiceFormProps {
  readonly customers: readonly { readonly id: string; readonly name: string }[];
}

/** Issues an invoice; the action opens its page on success. */
export function NewInvoiceForm({ customers }: NewInvoiceFormProps) {
  const [state, formAction] = useActionState(createInvoiceAction, initialState);
  return (
    <form
      action={formAction}
      className="flex flex-col gap-4 rounded-xl border border-stone-200 bg-white p-6"
      noValidate
    >
      <FormError message={state.formError} />
      <Select
        // React resets a form after its action runs, and a reset <select> ignores a new
        // defaultValue; the key makes it start again from the customer that was chosen.
        key={state.values?.customerId}
        name="customerId"
        label="Customer"
        placeholder="Choose a customer"
        required
        options={customers.map(({ id, name }) => ({ value: id, label: name }))}
        defaultValue={state.values?.customerId}
        errors={state.fieldErrors?.customerId}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          name="amount"
          label="Amount (GHS)"
          inputMode="decimal"
          required
          placeholder="450.00"
          defaultValue={state.values?.amount}
          errors={state.fieldErrors?.amount}
        />
        <Field
          name="dueDate"
          label="Due date (optional)"
          type="date"
          defaultValue={state.values?.dueDate}
          errors={state.fieldErrors?.dueDate}
        />
      </div>
      <Field
        name="description"
        label="What is it for? (optional)"
        maxLength={200}
        placeholder="e.g. Catering for 20 people"
        defaultValue={state.values?.description}
        errors={state.fieldErrors?.description}
      />
      <SubmitButton pendingLabel="Creating invoice…">Create invoice</SubmitButton>
    </form>
  );
}
