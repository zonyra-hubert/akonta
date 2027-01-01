/**
 * What counts as a committed secret. Each rule targets a credential format this project uses
 * or could plausibly hold (Paystack, Anthropic, GitHub, cloud keys, private keys), precise
 * enough that a hit is worth failing CI for.
 */
export interface SecretRule {
  readonly id: string;
  /** Shown with a finding: what leaked and what to do about it. */
  readonly description: string;
  /** Global, so every occurrence on a line is found. */
  readonly pattern: RegExp;
  /**
   * Whether a match is obviously made up (test fixtures such as `sk_test_0123…` or `sk_test_aaaa…`).
   * Given the whole match. Rules without it treat every match as real.
   */
  readonly isPlaceholder?: (match: string) => boolean;
}

const ASCENDING_HEX = "0123456789abcdef";
const DESCENDING_HEX = "fedcba9876543210";

/**
 * True for a key body no random generator would produce: at most four distinct characters
 * (`aaaa…`, `0000…dead`), or a run of the hex digits in order (`0123456789abcdef0123…`).
 * Real Paystack keys are 40 random hex digits, so this never excuses one.
 */
export function isPlaceholderKeyBody(body: string): boolean {
  const lower = body.toLowerCase();
  if (new Set(lower).size <= 4) return true;
  return [ASCENDING_HEX, DESCENDING_HEX].some((cycle) => {
    const start = cycle.indexOf(lower[0] ?? "");
    if (start < 0) return false;
    return [...lower].every((char, index) => char === cycle[(start + index) % cycle.length]);
  });
}

export const SECRET_RULES: readonly SecretRule[] = [
  {
    id: "paystack-secret-key",
    description: "Paystack secret key: roll it in the Paystack dashboard (Settings > API Keys) and keep it in .env",
    pattern: /\bsk_(?:live|test)_[0-9a-f]{40}\b/gi,
    isPlaceholder: (match) => isPlaceholderKeyBody(match.replace(/^sk_(?:live|test)_/i, "")),
  },
  {
    id: "anthropic-api-key",
    description: "Anthropic API key: revoke it at console.anthropic.com and keep the new one in .env",
    pattern: /\bsk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_-]{80,}/g,
  },
  {
    id: "private-key",
    description: "Private key: remove it, treat it as compromised and issue a new one",
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g,
  },
  {
    id: "github-token",
    description: "GitHub token: revoke it under Settings > Developer settings",
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/g,
  },
  {
    id: "aws-access-key-id",
    description: "AWS access key id: deactivate it in IAM",
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  },
  {
    id: "npm-token",
    description: "npm access token: revoke it on npmjs.com (Access Tokens) before publishing again",
    pattern: /\bnpm_[A-Za-z0-9]{36}\b/g,
  },
  {
    id: "slack-token",
    description: "Slack token: revoke it in the Slack app's settings",
    pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  },
];

/**
 * Files that hold secrets by their nature and never belong in git, whatever they contain.
 * `.env.example` is the one .env file that should be committed: it has names, never values.
 */
const FORBIDDEN_FILE_NAMES: readonly RegExp[] = [
  /^\.env$/,
  /^\.env\.(?!example$).+$/,
  /\.pem$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /\.key$/i,
  /^id_(?:rsa|dsa|ecdsa|ed25519)$/,
];

/** True when a tracked path is a secrets file (e.g. `apps/web/.env.local`, `deploy/server.pem`). */
export function isForbiddenPath(path: string): boolean {
  const name = path.split("/").pop() ?? path;
  return FORBIDDEN_FILE_NAMES.some((pattern) => pattern.test(name));
}

/**
 * A line carrying this marker is skipped, for the rare real need (documenting a key's shape).
 * Reviewers should see every use of it in the diff.
 */
export const ALLOW_MARKER = "secret-scan: allow";
