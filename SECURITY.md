# Security

Akonta holds small businesses' books and their Paystack secret keys, so security reports are
welcome and taken seriously.

## Reporting a vulnerability

Please **do not open a public issue**. Report it privately through GitHub's
[private vulnerability reporting](https://github.com/zonyra-hubert/akonta/security/advisories/new)
with what you found, how to reproduce it and what an attacker could do with it. You will get an
answer within a few days, and credit in the fix's release notes if you would like it.

In scope: the web app (`apps/web`), the API and worker (`apps/api`), the packages they use and
`@zonyra-hubert/paystack-mcp` (`packages/mcp`). Out of scope: Paystack's and Anthropic's own
services, and findings that need a compromised server or an owner's own device.

## How secrets are handled

| Secret | Where it lives | What protects it |
| --- | --- | --- |
| `AUTH_SECRET` | Environment only (`.env`, never committed) | Signs session cookies; the API derives its service-token key from it with HKDF. A production API refuses one shorter than 32 characters. |
| `PAYSTACK_KEY_ENCRYPTION_KEY` | Environment only | 32 random bytes sealing every stored Paystack key with AES-256-GCM, with the business id as associated data, so a sealed key copied to another business's row does not open. |
| Each business's Paystack secret key | `paystack_connections`, sealed | Checked with Paystack before it is stored, unsealed only for the call that needs it (verifying a webhook, starting a checkout, reconciling), never returned by the API (only its last four characters), never logged. |
| `ANTHROPIC_API_KEY`, `SENTRY_DSN` | Environment only | Read once at start-up and validated; third-party origins must be https. |
| Passwords | `users.password_hash` | scrypt (N = 2^14, r = 8, p = 1) with a per-user salt, compared in constant time. |

Rules the code and CI enforce:

- **Nothing secret is committed.** `pnpm secrets:scan` checks every tracked file for Paystack,
  Anthropic, GitHub, npm, AWS and Slack credentials and private keys, and fails on any tracked
  `.env` file (only `.env.example`, which has names and no values, belongs in git). CI runs it on
  every pull request. Test fixtures use obviously fake keys (`sk_test_0123…`, `sk_test_aaaa…`).
- **Nothing secret is logged or reported.** The logger redacts authorization headers, cookies and
  key fields; Sentry events carry no request bodies, cookies, query strings or IP addresses.
- **Nothing secret is baked into images.** The Docker images read every secret from the
  environment at run time.

If a key ever reaches git, it is compromised even once the commit is gone: rotate it first
(the Paystack dashboard, the Anthropic console), then remove it. Rotating `AUTH_SECRET` signs
everyone out; rotating `PAYSTACK_KEY_ENCRYPTION_KEY` means every business reconnects Paystack.

## More

[docs/security/owasp-checklist.md](docs/security/owasp-checklist.md) goes through the OWASP Top 10
(2021) one risk at a time: what Akonta does about each, where in the code, which tests hold it in
place, and what is still open.
