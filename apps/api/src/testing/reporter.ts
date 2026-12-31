import type { ErrorContext, ErrorReporter } from "../observability/error-reporter.js";

/** An error reporter that keeps what it was given, for tests. */
export function recordingReporter(): ErrorReporter & { readonly reports: { error: unknown; context: ErrorContext }[] } {
  const reports: { error: unknown; context: ErrorContext }[] = [];
  return {
    reports,
    capture: (error, context = {}) => void reports.push({ error, context }),
    flush: async () => true,
  };
}
