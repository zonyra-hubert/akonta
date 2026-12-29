import type { FullConfig } from "@playwright/test";
import { resetDatabase } from "./database.js";
import { startFakeAnthropic } from "./fakes/anthropic.js";
import { startFakePaystack } from "./fakes/paystack.js";
import { JOURNEY_SCRIPT } from "./script.js";
import { DATABASE_URL, PAYSTACK_TEST_SECRET_KEY, PORTS } from "./stack.js";

/**
 * Runs once, in Playwright's main process, after the web app, API and worker are up (Playwright
 * starts web servers first) and before any spec. They all connect to the database lazily, so
 * rebuilding it here is safe. The stand-ins live in this process for the whole run; the returned
 * function stops them.
 */
export default async function globalSetup(_config: FullConfig): Promise<() => Promise<void>> {
  await resetDatabase(DATABASE_URL);
  const [paystack, anthropic] = await Promise.all([
    startFakePaystack({ secretKeys: [PAYSTACK_TEST_SECRET_KEY] }, PORTS.paystack),
    startFakeAnthropic({ script: JOURNEY_SCRIPT }, PORTS.anthropic),
  ]);
  return async () => {
    await Promise.all([paystack.close(), anthropic.close()]);
  };
}
