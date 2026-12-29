import { defineConfig } from "vitest/config";

// Unit tests for the stand-in services only. The browser specs in tests/ run under Playwright
// (`pnpm e2e`), never here: they need the whole stack running.
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    passWithNoTests: true,
  },
});
