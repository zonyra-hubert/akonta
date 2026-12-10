import type { FieldErrors, FormState } from "@/lib/forms";
import { ApiError } from "./client";

/**
 * Turns a failed API call into form feedback.
 *
 * - Validation errors are shown next to the fields they belong to (renamed through
 *   `fieldMap` when the form and API name a field differently).
 * - Errors the user can act on (4xx) show the API's own message.
 * - Outages and our own bugs (5xx, network) show a calm, generic message.
 *
 * Anything that is not an ApiError is rethrown: it is a bug, not feedback.
 */
export function formStateFromApiError<T>(
  error: unknown,
  fieldMap: Partial<Record<string, keyof T & string>> = {},
): FormState<T> {
  if (!(error instanceof ApiError)) throw error;

  if (error.code === "VALIDATION_FAILED") {
    const fieldErrors: FieldErrors<T> = {};
    for (const [apiField, messages] of Object.entries(error.fieldErrors)) {
      const field = (fieldMap[apiField] ?? apiField) as keyof T & string;
      fieldErrors[field] = messages;
    }
    return { fieldErrors, formError: Object.keys(fieldErrors).length ? undefined : error.message };
  }

  if (error.status >= 400 && error.status < 500 && error.status !== 401) {
    return { formError: error.message };
  }
  if (error.code === "PAYSTACK_UNAVAILABLE") return { formError: error.message };
  return { formError: "Something went wrong on our side. Please try again." };
}
