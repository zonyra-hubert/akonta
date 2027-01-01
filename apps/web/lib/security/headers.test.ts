import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";
import { PAYSTACK_CHECKOUT_ORIGIN, contentSecurityPolicy, webSecurityHeaders } from "./headers";

/** The CSP as a map of directive -> sources, so tests do not depend on directive order. */
function directives(policy: string): Map<string, string[]> {
  return new Map(
    policy.split(";").map((part) => {
      const [name, ...sources] = part.trim().split(/\s+/);
      return [name!, sources];
    }),
  );
}

function header(name: string, dev = false): string | undefined {
  return webSecurityHeaders({ dev }).find((entry) => entry.key === name)?.value;
}

describe("contentSecurityPolicy", () => {
  const production = directives(contentSecurityPolicy({ dev: false }));

  it("keeps every fetch to our own origin by default", () => {
    expect(production.get("default-src")).toEqual(["'self'"]);
    expect(production.get("connect-src")).toEqual(["'self'"]);
  });

  it("forbids framing, plugins and <base> rewrites outright", () => {
    expect(production.get("frame-ancestors")).toEqual(["'none'"]);
    expect(production.get("frame-src")).toEqual(["'none'"]);
    expect(production.get("object-src")).toEqual(["'none'"]);
    expect(production.get("base-uri")).toEqual(["'self'"]);
  });

  it("lets forms post only to us and hand the payer over to Paystack's checkout", () => {
    expect(production.get("form-action")).toEqual(["'self'", PAYSTACK_CHECKOUT_ORIGIN]);
  });

  it("never allows eval or WebSockets in a production build", () => {
    expect(production.get("script-src")).not.toContain("'unsafe-eval'");
    expect(production.get("connect-src")).not.toContain("ws:");
  });

  it("allows eval and the hot reloader's socket only under next dev", () => {
    const dev = directives(contentSecurityPolicy({ dev: true }));
    expect(dev.get("script-src")).toContain("'unsafe-eval'");
    expect(dev.get("connect-src")).toContain("ws:");
  });

  it("loads scripts from no other site", () => {
    for (const source of production.get("script-src") ?? []) {
      expect(source).toMatch(/^'/);
    }
  });
});

describe("webSecurityHeaders", () => {
  it("sets the headers that stop sniffing, framing and referrer leaks", () => {
    expect(header("X-Content-Type-Options")).toBe("nosniff");
    expect(header("X-Frame-Options")).toBe("DENY");
    expect(header("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(header("Cross-Origin-Opener-Policy")).toBe("same-origin");
    expect(header("Permissions-Policy")).toContain("camera=()");
  });

  it("sends HSTS from production builds only", () => {
    expect(header("Strict-Transport-Security")).toBe("max-age=31536000; includeSubDomains");
    expect(header("Strict-Transport-Security", true)).toBeUndefined();
  });

  it("never sends the same header twice", () => {
    const keys = webSecurityHeaders({ dev: false }).map((entry) => entry.key.toLowerCase());
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("next.config.ts", () => {
  it("applies the headers to every path and hides X-Powered-By", async () => {
    expect(nextConfig.poweredByHeader).toBe(false);
    const rules = (await nextConfig.headers?.()) ?? [];
    expect(rules).toHaveLength(1);
    expect(rules[0]!.source).toBe("/:path*");
    expect(rules[0]!.headers.map((entry) => entry.key)).toContain("Content-Security-Policy");
  });
});
