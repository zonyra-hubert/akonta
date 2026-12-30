import { defineConfig } from "vitest/config";

// Static checks of compose.yaml, the Dockerfile and the Postgres init script: no Docker needed.
// CI's docker job builds the images and starts the stack for real.
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
