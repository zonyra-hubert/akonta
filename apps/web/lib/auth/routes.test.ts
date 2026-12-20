import { describe, expect, it } from "vitest";
import { ROUTES, decideRouteAccess, homePathFor, invoicePath, isProtectedPath, safeCallbackUrl } from "./routes";

describe("isProtectedPath", () => {
  it.each(["/dashboard", "/dashboard/payments", ROUTES.customers, ROUTES.chat, ROUTES.newInvoice, invoicePath("inv_1"), "/onboarding", "/onboarding/step-2"])("protects %s", (path) => {
    expect(isProtectedPath(path)).toBe(true);
  });

  it.each(["/", "/sign-in", "/sign-up", "/payment-complete", "/dashboards", "/onboarding-guide", "/api/auth/session"])(
    "leaves %s public",
    (path) => {
      expect(isProtectedPath(path)).toBe(false);
    },
  );
});

describe("decideRouteAccess", () => {
  it("sends signed-out visitors of protected pages to sign-in, remembering the page", () => {
    expect(decideRouteAccess("/dashboard/payments", false)).toEqual({
      action: "redirect",
      to: "/sign-in?callbackUrl=%2Fdashboard%2Fpayments",
    });
  });

  it("lets signed-out visitors see public and guest pages", () => {
    expect(decideRouteAccess("/", false)).toEqual({ action: "allow" });
    expect(decideRouteAccess(ROUTES.signIn, false)).toEqual({ action: "allow" });
    expect(decideRouteAccess(ROUTES.signUp, false)).toEqual({ action: "allow" });
  });

  it("lets signed-in users through to protected pages", () => {
    expect(decideRouteAccess(ROUTES.dashboard, true)).toEqual({ action: "allow" });
    expect(decideRouteAccess(ROUTES.onboarding, true)).toEqual({ action: "allow" });
  });

  it("sends signed-in users away from sign-in and sign-up", () => {
    expect(decideRouteAccess(ROUTES.signIn, true)).toEqual({ action: "redirect", to: ROUTES.dashboard });
    expect(decideRouteAccess(ROUTES.signUp, true)).toEqual({ action: "redirect", to: ROUTES.dashboard });
  });
});

describe("safeCallbackUrl", () => {
  it.each([
    ["/dashboard", "/dashboard"],
    ["/dashboard/payments?page=2", "/dashboard/payments?page=2"],
    ["/dashboard#recent", "/dashboard#recent"],
    ["/dashboard/../onboarding", "/onboarding"],
  ])("keeps the local path %s", (input, expected) => {
    expect(safeCallbackUrl(input)).toBe(expected);
  });

  it.each([
    ["an absolute URL", "https://evil.example/phish"],
    ["a protocol-relative URL", "//evil.example"],
    ["a backslash trick", "/\\evil.example"],
    ["a javascript: URL", "javascript:alert(1)"],
    ["a relative path", "dashboard"],
    ["an empty string", ""],
    ["a very long value", `/${"a".repeat(600)}`],
    ["a non-string", ["/dashboard"]],
    ["undefined", undefined],
  ])("falls back for %s", (_label, input) => {
    expect(safeCallbackUrl(input)).toBe(ROUTES.dashboard);
  });

  it("uses the given fallback", () => {
    expect(safeCallbackUrl("https://evil.example", "/onboarding")).toBe("/onboarding");
  });
});

describe("homePathFor", () => {
  it("sends users without a business to onboarding", () => {
    expect(homePathFor({ businessId: null })).toBe(ROUTES.onboarding);
  });

  it("sends users with a business to the dashboard", () => {
    expect(homePathFor({ businessId: "biz_1" })).toBe(ROUTES.dashboard);
  });
});
