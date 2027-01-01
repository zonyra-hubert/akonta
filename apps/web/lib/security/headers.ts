/**
 * Response headers for every page and route the web app serves, set from next.config.ts.
 *
 * The dashboard shows a business's books, so the main threats are another site framing it
 * (clickjacking an "Approve" button), injected markup running script, and pages or URLs leaking
 * to third parties. Each header below answers one of those.
 */

/** Where Paystack's hosted checkout lives: payment forms may hand the browser over to it. */
export const PAYSTACK_CHECKOUT_ORIGIN = "https://checkout.paystack.com";

export interface WebSecurityHeadersOptions {
  /**
   * `next dev`: React's dev build needs eval for its debugging tools and the hot reloader talks
   * over a WebSocket, so the policy relaxes exactly those two. Never true in a production build.
   */
  readonly dev: boolean;
}

export interface Header {
  readonly key: string;
  readonly value: string;
}

/**
 * The Content-Security-Policy. Scripts and styles are limited to our own origin; inline ones stay
 * allowed because the App Router inlines its bootstrap and flight data (a nonce would need every
 * page rendered dynamically). React escapes everything it renders, so the policy is the second
 * line of defence, and the directives that matter most here, framing, plugins, <base> and where
 * forms may post, are fully locked down.
 */
export function contentSecurityPolicy({ dev }: WebSecurityHeadersOptions): string {
  const directives: Record<string, readonly string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'", ...(dev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:"],
    "font-src": ["'self'", "data:"],
    // The chat streams from our own /api/chat; the browser never calls the API directly.
    "connect-src": ["'self'", ...(dev ? ["ws:"] : [])],
    "frame-ancestors": ["'none'"],
    "frame-src": ["'none'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    // Without JavaScript, starting a checkout is a plain form post that redirects to Paystack.
    "form-action": ["'self'", PAYSTACK_CHECKOUT_ORIGIN],
  };
  // No upgrade-insecure-requests: a production build served on http://localhost (Docker Compose,
  // the end-to-end tests) would then fetch its own scripts over https and fail. HSTS covers https.
  return Object.entries(directives)
    .map(([name, sources]) => [name, ...sources].join(" "))
    .join("; ");
}

/** Every header, in the shape next.config.ts's `headers()` expects. */
export function webSecurityHeaders(options: WebSecurityHeadersOptions): Header[] {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(options) },
    { key: "X-Content-Type-Options", value: "nosniff" },
    // For browsers that predate frame-ancestors.
    { key: "X-Frame-Options", value: "DENY" },
    // Other sites learn at most our origin, never a path such as /dashboard/invoices/<id>.
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // The dashboard needs none of these; denying them limits what injected script could reach.
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    // Browsers ignore HSTS over plain http, so a local production build is unaffected.
    ...(options.dev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]),
  ];
}
