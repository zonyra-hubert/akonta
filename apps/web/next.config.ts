import path from "node:path";
import { config } from "dotenv";
import type { NextConfig } from "next";

// The monorepo keeps a single .env at the repo root (shared with the API and Prisma).
// Next.js only reads apps/web/.env*, and has already done so by the time this file
// runs, so load the root file on top. dotenv never overrides a variable that is
// already set, so the real environment and apps/web/.env* still win. Scripts run with
// apps/web as the working directory.
config({ path: path.resolve(process.cwd(), "../../.env"), quiet: true });

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // ESLint runs as its own task (`pnpm lint`, and in CI), so `next build` does not lint again.
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
