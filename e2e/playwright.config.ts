import { defineConfig, devices } from "@playwright/test";
import { API_URL, WEB_URL, stackEnv, workerEnv } from "./src/stack.js";

const CI = Boolean(process.env.CI);
const env = stackEnv();
/** Every server runs from the repo root, against what `pnpm build` produced. */
const ROOT = new URL("..", import.meta.url).pathname;

/**
 * The browser journey against the real stack. Run it with `pnpm e2e` from the repo root, which
 * builds the web app and API first. Needs PostgreSQL and Redis (see README); Paystack and Claude
 * are local stand-ins started by global setup, so no keys or network access are needed.
 */
export default defineConfig({
  testDir: "./tests",
  // One journey through one shared database: specs run in order, in one browser.
  fullyParallel: false,
  workers: 1,
  forbidOnly: CI,
  // A retry starts the journey from scratch with a new account, so it is safe; locally a failure
  // should be looked at, not retried away.
  retries: CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: CI ? [["github"], ["html", { open: "never" }]] : [["list"], ["html", { open: "never" }]],
  globalSetup: "./src/global-setup.ts",
  use: {
    baseURL: WEB_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    // The smoke checks first: if the stack is not up, the journey is skipped rather than failing
    // on its first click with a misleading error.
    { name: "stack", testMatch: /stack\.spec\.ts$/, use: { ...devices["Desktop Chrome"] } },
    {
      name: "journey",
      testMatch: /journey\.spec\.ts$/,
      dependencies: ["stack"],
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: [
    {
      name: "api",
      command: "node --env-file-if-exists=.env apps/api/dist/index.js",
      cwd: ROOT,
      env,
      url: `${API_URL}/health`,
      timeout: 60_000,
      reuseExistingServer: !CI,
      gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
    },
    {
      name: "worker",
      command: "node --env-file-if-exists=.env apps/api/dist/worker.js",
      cwd: ROOT,
      env: workerEnv(),
      // The worker serves nothing, so wait for its ready line instead of a URL.
      wait: { stdout: /akonta-worker posting Paystack events/ },
      stdout: "pipe",
      timeout: 60_000,
      gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
    },
    {
      name: "web",
      command: `pnpm --filter @akonta/web exec next start --port ${new URL(WEB_URL).port}`,
      cwd: ROOT,
      env,
      url: WEB_URL,
      timeout: 120_000,
      reuseExistingServer: !CI,
      gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
    },
  ],
});
