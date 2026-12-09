import path from "node:path";
import { loadEnvConfig } from "@next/env";
import type { NextConfig } from "next";

// The monorepo keeps a single .env at the repo root (shared with the API and Prisma).
// Next.js only looks in apps/web by default, so load the root file too. Scripts run
// with apps/web as the working directory, and variables already set in the
// environment always win over the file.
loadEnvConfig(path.resolve(process.cwd(), "../.."));

const nextConfig: NextConfig = {
  reactStrictMode: true,
};

export default nextConfig;
