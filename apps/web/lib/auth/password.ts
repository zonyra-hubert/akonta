import { randomBytes, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from "node:crypto";

/**
 * Password hashing with scrypt from node:crypto: memory-hard, built into Node, and free
 * of native add-ons that complicate deploys.
 *
 * Hashes are self-describing ("scrypt$N$r$p$salt$key", salt and key in base64url), so
 * the cost parameters can be raised later without breaking existing hashes: verification
 * always uses the parameters stored in the hash itself.
 */

/** Cost parameters. N = 2^14 uses 16 MiB per hash, inside Node's default 32 MiB limit. */
export const SCRYPT_PARAMS = { N: 2 ** 14, r: 8, p: 1 } as const;
const SALT_BYTES = 16;
const KEY_BYTES = 64;
const PREFIX = "scrypt";

/** Upper bounds accepted when parsing a stored hash, so a corrupt row cannot exhaust memory. */
const MAX_N = 2 ** 20;
const MAX_R = 32;
const MAX_P = 16;

function deriveKey(password: string, salt: Buffer, keyLength: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // maxmem must cover 128 * N * r bytes; give it headroom over the default.
    const maxmem = 256 * (options.N ?? SCRYPT_PARAMS.N) * (options.r ?? SCRYPT_PARAMS.r);
    scryptCallback(password.normalize("NFKC"), salt, keyLength, { ...options, maxmem }, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

/** Hashes a password with a fresh random salt. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await deriveKey(password, salt, KEY_BYTES, SCRYPT_PARAMS);
  const { N, r, p } = SCRYPT_PARAMS;
  return [PREFIX, N, r, p, salt.toString("base64url"), key.toString("base64url")].join("$");
}

interface ParsedHash {
  readonly N: number;
  readonly r: number;
  readonly p: number;
  readonly salt: Buffer;
  readonly key: Buffer;
}

function parsePositiveInt(value: string | undefined, max: number): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return n > 0 && n <= max ? n : null;
}

function parseHash(stored: string): ParsedHash | null {
  const [prefix, rawN, rawR, rawP, rawSalt, rawKey, ...rest] = stored.split("$");
  if (prefix !== PREFIX || rest.length > 0 || !rawSalt || !rawKey) return null;

  const N = parsePositiveInt(rawN, MAX_N);
  const r = parsePositiveInt(rawR, MAX_R);
  const p = parsePositiveInt(rawP, MAX_P);
  // scrypt requires N to be a power of two greater than 1.
  if (N === null || N < 2 || (N & (N - 1)) !== 0 || r === null || p === null) return null;

  const salt = Buffer.from(rawSalt, "base64url");
  const key = Buffer.from(rawKey, "base64url");
  if (salt.length === 0 || key.length === 0) return null;
  return { N, r, p, salt, key };
}

/**
 * Checks a password against a stored hash in constant time.
 *
 * Returns false (never throws) for a wrong password or a malformed hash, so callers can
 * treat every failure the same way and leak nothing about which one happened.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parseHash(stored);
  if (!parsed) return false;
  const { N, r, p, salt, key } = parsed;
  const candidate = await deriveKey(password, salt, key.length, { N, r, p });
  return timingSafeEqual(candidate, key);
}

/**
 * True when a stored hash was made with different cost parameters than today's (or is
 * unreadable), so the caller can re-hash the password after a successful sign-in.
 */
export function needsRehash(stored: string): boolean {
  const parsed = parseHash(stored);
  if (!parsed) return true;
  return parsed.N !== SCRYPT_PARAMS.N || parsed.r !== SCRYPT_PARAMS.r || parsed.p !== SCRYPT_PARAMS.p;
}
