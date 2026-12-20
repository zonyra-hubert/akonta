/**
 * Which pages need a session and where people land. Pure functions, so the rules run
 * the same in middleware (edge) and server components, and are easy to unit test.
 */

export const ROUTES = {
  home: "/",
  signIn: "/sign-in",
  signUp: "/sign-up",
  onboarding: "/onboarding",
  dashboard: "/dashboard",
  customers: "/dashboard/customers",
  invoices: "/dashboard/invoices",
  newInvoice: "/dashboard/invoices/new",
  /** Ask the finance agent about the business. */
  chat: "/dashboard/chat",
  /** Public: where customers land after paying an invoice. Must match the API's config. */
  paymentComplete: "/payment-complete",
} as const;

export function invoicePath(invoiceId: string): string {
  return `${ROUTES.invoices}/${encodeURIComponent(invoiceId)}`;
}

/** Pages (and everything below them) that require a signed-in user. */
const PROTECTED_PREFIXES: readonly string[] = [ROUTES.dashboard, ROUTES.onboarding];

/** Pages that make no sense once signed in. */
const GUEST_ONLY_PATHS: readonly string[] = [ROUTES.signIn, ROUTES.signUp];

export type RouteDecision = { readonly action: "allow" } | { readonly action: "redirect"; readonly to: string };

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((prefix) => matchesPrefix(pathname, prefix));
}

/**
 * Decides whether a request may proceed.
 *
 * Signed-out visitors to a protected page go to sign-in, remembering where they were
 * headed; signed-in users are sent from sign-in/sign-up to the dashboard. Whether a
 * user still needs onboarding needs the database, so the pages decide that themselves.
 */
export function decideRouteAccess(pathname: string, isSignedIn: boolean): RouteDecision {
  if (!isSignedIn && isProtectedPath(pathname)) {
    const params = new URLSearchParams({ callbackUrl: pathname });
    return { action: "redirect", to: `${ROUTES.signIn}?${params.toString()}` };
  }
  if (isSignedIn && GUEST_ONLY_PATHS.includes(pathname)) {
    return { action: "redirect", to: ROUTES.dashboard };
  }
  return { action: "allow" };
}

/**
 * Accepts a post-sign-in destination only if it is a path on this site, so a crafted
 * `?callbackUrl=https://evil.example` link cannot turn sign-in into an open redirect.
 */
export function safeCallbackUrl(value: unknown, fallback: string = ROUTES.dashboard): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) return fallback;
  // "//host" and "/\host" are protocol-relative URLs that browsers send off-site.
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  try {
    const url = new URL(value, "http://akonta.local");
    if (url.origin !== "http://akonta.local") return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}

/** Where a signed-in user belongs: onboarding until they have a business. */
export function homePathFor(user: { readonly businessId: string | null }): string {
  return user.businessId ? ROUTES.dashboard : ROUTES.onboarding;
}
