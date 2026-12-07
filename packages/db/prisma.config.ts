import { config } from "dotenv";
import { defineConfig } from "prisma/config";

// Scripts run from packages/db; the single source of env vars is the repo-root .env.
config({ path: ["../../.env", ".env"], quiet: true });

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    // Only migrate/introspect commands need a URL; `prisma generate` works without one.
    url: process.env.DATABASE_URL ?? "",
  },
});
