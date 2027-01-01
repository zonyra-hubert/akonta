# OWASP Top 10 (2021) checklist

Each risk, what Akonta does about it, where that lives and which tests keep it true. "Open"
lists what is knowingly not done yet, so it is a decision rather than an oversight. Reviewed on
day 24 of the build; update it with any change to authentication, tenancy, secrets or headers.

## A01 Broken access control

The main risk for a multi-tenant ledger: one business seeing or changing another's books.

- Every `/v1` route sits behind `requireUser` (a 60-second HS256 service token from the web app,
  user reloaded on every request) and, apart from `/v1/me`, `requireBusiness`
  (`apps/api/src/auth/authenticate.ts`).
- The business always comes from the session, never from the request: bodies carrying a
  `businessId` are ignored, and the agent's tools have no business argument at all
  (`ToolContext.businessId`, `packages/agent/src/tool.ts`).
- Every store query is scoped by business id, including the row-locking raw SQL; another
  business's invoice, customer or proposal answers exactly like one that does not exist.
- Webhooks are per business URL and verified with that business's own Paystack key, so one
  merchant cannot post events into another's books.
- Write actions the agent proposes run only when the owner approves them, at most once.
- Tests: `apps/api/src/security/route-guards.test.ts` (every route, one table),
  `apps/api/src/security/business-isolation.integration.test.ts` (two businesses over the real
  routes and PostgreSQL), the per-store isolation tests, and the agent's
  "never offers the model a way to pick the business" definition test.
- Open: no roles within a business (one owner per business today).

## A02 Cryptographic failures

- Paystack keys sealed with AES-256-GCM, business id as associated data
  (`apps/api/src/crypto/secret-box.ts`); passwords hashed with scrypt (`apps/web/lib/auth/password.ts`).
- Webhook signatures: HMAC-SHA512 over the raw bytes, compared with `timingSafeEqual`
  (`packages/paystack/src/webhook-signature.ts`).
- HSTS from both apps in production; a production API refuses plain-http public origins and an
  `AUTH_SECRET` under 32 characters (`productionConfigProblems`, `apps/api/src/config.ts`).
- Calls carrying our secrets (Paystack, Anthropic) must be https unless they go to localhost.
- Open: rotating `PAYSTACK_KEY_ENCRYPTION_KEY` needs every business to reconnect (no re-seal job).

## A03 Injection

- Every request body, query and environment variable is parsed with Zod at the boundary.
- SQL goes through Prisma; the two raw queries are tagged templates, so values are parameters.
- React escapes everything it renders (render tests check payer names such as `<img src=x>`).
- Prompt injection: the agent cannot write anything by itself, every figure in an answer must
  come from a tool result (the guardrail), and the eval suite carries prompt-injection cases.
- Log injection: caller-supplied request ids are kept only if they look like ids.

## A04 Insecure design

- Double-entry ledger that rejects unbalanced entries; money as integer pesewas.
- Idempotency keys on webhook events and ledger postings, so Paystack's retries never double-post.
- Agent writes are proposals with a 15-minute expiry and explicit approval.
- Reconciliation flags differences between Paystack settlements and the books daily.

## A05 Security misconfiguration

- Security headers on every API response (`apps/api/src/http/security-headers.ts`: CSP
  `default-src 'none'`, nosniff, no framing, no-referrer, `Cache-Control: no-store`) and every web
  page (`apps/web/lib/security/headers.ts`: CSP, framing, Permissions-Policy, Referrer-Policy).
- No `X-Powered-By`; error responses never carry stack traces or internal messages.
- CORS allows only `WEB_ORIGIN`; JSON bodies are capped at 100 kB.
- Containers run as a non-root user; Compose binds PostgreSQL and Redis to loopback only.
- Open: the web CSP allows inline scripts, because the App Router inlines its bootstrap; moving
  to per-request nonces would make every page dynamic.

## A06 Vulnerable and outdated components

- CI's security job runs `pnpm audit --prod --audit-level high`; patched transitive versions are
  held in `pnpm-workspace.yaml` under `overrides`. Dependabot opens update pull requests.
- Open: a low/moderate `glob` advisory in Sentry's build-time bundler plugins, waiting on Sentry.

## A07 Identification and authentication failures

- Auth.js credentials sign-in with JWT sessions in httpOnly cookies; callback URLs are checked so
  sign-in cannot redirect off-site (`safeCallbackUrl`, `apps/web/lib/auth/routes.ts`).
- Service tokens from web to API live 60 seconds and are bound to issuer and audience.
- Open: no rate limit or lockout on sign-in yet, no email verification, no multi-factor sign-in.
  Rate limiting sign-in attempts per email and per IP is the next change here.

## A08 Software and data integrity failures

- Webhook events are accepted only with a valid signature and stored raw before processing.
- `pnpm install --frozen-lockfile` everywhere (CI and Docker), so builds use the reviewed lockfile.
- Migrations are checked against the schema in CI (`pnpm db:check`).

## A09 Security logging and monitoring failures

- One structured access line per request with a request id; secrets redacted from every line.
- Unexpected errors and jobs that failed their last attempt are logged and reported to Sentry,
  without bodies, cookies, query strings or IPs; withheld agent answers are logged as counts.
- Open: no alerting on repeated authentication failures.

## A10 Server-side request forgery

- The API calls only Paystack and Anthropic, at origins fixed by configuration (https unless
  localhost); nothing a user sends becomes a URL the server fetches.
- Paystack checkout URLs come from Paystack's own responses, not from the request.

## Secrets in the repository

`pnpm secrets:scan` (CI: security job) fails on any committed credential or `.env` file. See
[SECURITY.md](../../SECURITY.md) for how each secret is stored and how to rotate one.
