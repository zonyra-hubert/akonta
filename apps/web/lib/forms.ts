import { z } from "zod";

/** Validation messages keyed by form field, ready to render next to each input. */
export type FieldErrors<T> = Partial<Record<keyof T & string, string[]>>;

/**
 * What a server action returns to its form via useActionState.
 *
 * `values` echoes back what the user typed (never passwords) so a failed submit does not
 * wipe the form; `formError` is a message that belongs to no single field.
 */
export interface FormState<T> {
  readonly fieldErrors?: FieldErrors<T>;
  readonly formError?: string;
  readonly values?: Partial<Record<keyof T & string, string>>;
}

export type ParseResult<T> =
  | { readonly success: true; readonly data: T }
  | { readonly success: false; readonly fieldErrors: FieldErrors<T> };

/**
 * Validates submitted form data against a Zod object schema.
 *
 * Only the schema's own keys are read, and repeated keys keep their first value, so a
 * crafted request cannot smuggle extra fields or arrays into the parsed result.
 */
export function parseFormData<S extends z.ZodObject>(
  schema: S,
  formData: FormData,
): ParseResult<z.output<S>> {
  const raw: Record<string, unknown> = {};
  for (const key of Object.keys(schema.shape)) {
    const value = formData.get(key);
    // Files are never valid input for these forms; treat them as missing.
    raw[key] = typeof value === "string" ? value : undefined;
  }

  const result = schema.safeParse(raw);
  if (result.success) return { success: true, data: result.data };
  return {
    success: false,
    fieldErrors: z.flattenError(result.error).fieldErrors as FieldErrors<z.output<S>>,
  };
}

/** Picks the named fields from form data as strings, for echoing back after a failure. */
export function pickValues<K extends string>(formData: FormData, keys: readonly K[]): Partial<Record<K, string>> {
  const values: Partial<Record<K, string>> = {};
  for (const key of keys) {
    const value = formData.get(key);
    if (typeof value === "string") values[key] = value;
  }
  return values;
}
