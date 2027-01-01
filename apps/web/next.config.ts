import path from "node:path";
import { config } from "dotenv";
import type { NextConfig } from "next";
import { webSecurityHeaders } from "./lib/security/headers";

// The monorepo keeps a single .env at the repo root (shared with the API and Prisma).
// Next.js only reads apps/web/.env*, and has already done so by the time this file
// runs, so load the root file on top. dotenv never overrides a variable that is
// already set, so the real environment and apps/web/.env* still win. Scripts run with
// apps/web as the working directory.
config({ path: path.resolve(process.cwd(), "../../.env"), quiet: true });

/**
 * `NEXT_OUTPUT=standalone` (set by the Docker image build) makes `next build` also write a
 * self-contained server to .next/standalone: server.js plus only the node_modules it traces,
 * so the image needs neither pnpm nor the workspace. Everywhere else the build stays as it was,
 * since `next start` does not serve standalone output.
 */
const standalone = process.env.NEXT_OUTPUT === "standalone";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  ...(standalone && {
    output: "standalone",
    // Trace from the repo root so workspace packages (@akonta/db, its generated Prisma
    // client, @akonta/ledger…) are copied into the standalone output too.
    outputFileTracingRoot: path.resolve(process.cwd(), "../.."),
  }),
  // ESLint runs as its own task (`pnpm lint`, and in CI), so `next build` does not lint again.
  eslint: { ignoreDuringBuilds: true },
  poweredByHeader: false,
  // CSP, framing, sniffing, referrer and HSTS headers on every page and route (lib/security/headers.ts).
  async headers() {
    return [{ source: "/:path*", headers: webSecurityHeaders({ dev: process.env.NODE_ENV !== "production" }) }];
  },
};

export default nextConfig;
