import type { RequestHandler } from "express";

/**
 * Response headers every API answer carries. The API only ever returns JSON (or NDJSON for the
 * chat stream) to the web app's server and to Paystack, never HTML to a browser, so it can be
 * much stricter than a web page: nothing it returns should be rendered, framed, sniffed into
 * another type or kept in a cache.
 *
 * Written out by hand rather than with helmet: the set is small, fixed and reviewable in one
 * place, and each header below says why it is there.
 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  // A JSON body opened directly in a browser must not run anything or load anything.
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  // Never guess a type other than the one declared (e.g. treat JSON as HTML or script).
  "X-Content-Type-Options": "nosniff",
  // Older browsers that ignore frame-ancestors.
  "X-Frame-Options": "DENY",
  // Links out of an API response carry no URL (which may hold ids) to the other site.
  "Referrer-Policy": "no-referrer",
  // Other sites may not embed our responses (e.g. via <script> or <img>) even without CORS.
  "Cross-Origin-Resource-Policy": "same-site",
  "Cross-Origin-Opener-Policy": "same-origin",
  // Answers are about one business's books: no browser or proxy cache may keep a copy.
  "Cache-Control": "no-store",
});

/**
 * HTTP Strict Transport Security, sent only when the API is served over https: on plain http
 * (local development) browsers ignore it anyway, and pinning localhost to https would break
 * other local services. A year, the value hstspreload.org asks for.
 */
export const HSTS_HEADER = "max-age=31536000; includeSubDomains";

export interface SecurityHeadersOptions {
  /** True when the public origin is https; adds Strict-Transport-Security. */
  readonly https: boolean;
}

/** Sets {@link SECURITY_HEADERS} (and HSTS over https) on every response. Mount it first. */
export function securityHeaders({ https }: SecurityHeadersOptions): RequestHandler {
  const headers = https ? { ...SECURITY_HEADERS, "Strict-Transport-Security": HSTS_HEADER } : SECURITY_HEADERS;
  return (_req, res, next) => {
    res.set(headers);
    next();
  };
}
