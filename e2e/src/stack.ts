/**
 * The stack the browser specs run against: the real web app, API and worker, built from this
 * checkout, plus local stand-ins for Paystack and Claude. Everything here is fixed rather than
 * random, because Playwright evaluates its config in every worker process and they must agree.
 *
 * Ports sit next to the development ones (3000/4000), so `pnpm dev` can keep running.
 */

export const PORTS = {
  web: 3100,
  api: 4100,
  paystack: 4110,
  anthropic: 4120,
} as const;

export const WEB_URL = `http://localhost:${PORTS.web}`;
export const API_URL = `http://localhost:${PORTS.api}`;
export const PAYSTACK_URL = `http://127.0.0.1:${PORTS.paystack}`;
export const ANTHROPIC_URL = `http://127.0.0.1:${PORTS.anthropic}`;

/**
 * The database the run uses. Its `public` schema is DROPPED and rebuilt from the migrations on
 * every run, so it must be a throwaway one: see {@link assertThrowawayDatabase}.
 */
export const DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? "postgresql://akonta:akonta@localhost:5432/akonta_e2e?schema=public";

/**
 * Redis for the payment queue. Job ids are webhook event ids, which are new on every run, so jobs
 * a previous run left behind are skipped by the worker rather than booked; nothing is flushed.
 */
export const REDIS_URL = process.env.E2E_REDIS_URL ?? "redis://localhost:6379/14";

/**
 * The one Paystack account the fake knows. A made-up key in Paystack's format: it only ever
 * reaches the fake on localhost.
 */
export const PAYSTACK_TEST_SECRET_KEY = "sk_test_e2e0000000000000000000000000000000000000";

/**
 * Secrets for this run only. They sign sessions and seal Paystack keys in the throwaway
 * database, so fixed, public values are fine and keep runs reproducible.
 */
const AUTH_SECRET = "e2e-auth-secret-not-for-production-use";
const PAYSTACK_KEY_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
/** Satisfies the API's sk-ant- check; the fake Anthropic API accepts any key. */
const ANTHROPIC_API_KEY = "sk-ant-e2e-placeholder";

/**
 * The worker's environment: the stack's, with reconciliation off. It would call the Paystack
 * stand-in for settlements on a schedule, which the journey does not cover; the blank key turns
 * it off even when a developer's .env sets one.
 */
export function workerEnv(): Record<string, string> {
  return { ...stackEnv(), PAYSTACK_KEY_ENCRYPTION_KEY: "" };
}

/**
 * Environment for the API, worker and web app. Every variable they read is set, so nothing from
 * a developer's root .env (a tunnel URL, a real Anthropic key) leaks into the run: Node's
 * --env-file and dotenv never override a variable that is already set.
 */
export function stackEnv(): Record<string, string> {
  return {
    NODE_ENV: "production",
    DATABASE_URL,
    REDIS_URL,
    AUTH_SECRET,
    // API
    PORT: String(PORTS.api),
    WEB_ORIGIN: WEB_URL,
    API_PUBLIC_URL: API_URL,
    PAYSTACK_KEY_ENCRYPTION_KEY,
    PAYSTACK_CALLBACK_URL: `${WEB_URL}/dashboard`,
    PAYSTACK_BASE_URL: PAYSTACK_URL,
    ANTHROPIC_API_KEY,
    ANTHROPIC_BASE_URL: ANTHROPIC_URL,
    ANTHROPIC_MODEL: "claude-e2e-scripted",
    AGENT_MAX_STEPS: "6",
    AGENT_TIMEOUT_MS: "20000",
    WORKER_CONCURRENCY: "2",
    // Web
    AUTH_URL: WEB_URL,
    API_URL,
    NEXT_PUBLIC_API_URL: API_URL,
  };
}
