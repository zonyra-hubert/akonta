"use client";

import { useActionState } from "react";
import { connectPaystackAction, type ConnectPaystackState } from "@/app/dashboard/paystack-actions";
import { Field } from "@/components/ui/field";
import { FormError } from "@/components/ui/form-error";
import { SubmitButton } from "@/components/ui/submit-button";

const initialState: ConnectPaystackState = {};

export function ConnectPaystackForm() {
  const [state, formAction] = useActionState(connectPaystackAction, initialState);
  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
      <FormError message={state.formError} />
      <Field
        name="secretKey"
        label="Test secret key"
        type="password"
        autoComplete="off"
        spellCheck={false}
        required
        placeholder="sk_test_…"
        hint="Paystack dashboard → Settings → API Keys & Webhooks. We check it with Paystack and store it encrypted."
        errors={state.fieldErrors?.secretKey}
      />
      <Field
        name="publicKey"
        label="Test public key (optional)"
        autoComplete="off"
        spellCheck={false}
        placeholder="pk_test_…"
        defaultValue={state.values?.publicKey}
        errors={state.fieldErrors?.publicKey}
      />
      <SubmitButton pendingLabel="Checking with Paystack…">Connect Paystack</SubmitButton>
    </form>
  );
}
