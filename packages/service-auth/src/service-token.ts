import { hkdfSync } from "node:crypto";
import { SignJWT, errors, jwtVerify } from "jose";

/**
 * Service tokens let the web app call the API on behalf of a signed-in user.
 *
 * The browser never talks to the API with its session cookie. Instead the Next.js server,
 * which has already checked the Auth.js session, mints a JWT that names the user and lives
 * for a minute, and sends it as `Authorization: Bearer …`. The API verifies it and loads
 * the user (and their business) from the database itself, so the token carries identity
 * only, never permissions or tenant ids that could go stale.
 *
 * Both sides derive the signing key from AUTH_SECRET with HKDF, so there is no extra secret
 * to manage, and the raw AUTH_SECRET is never used directly as a JWT key.
 */

export const SERVICE_TOKEN_ISSUER = "akonta-web";
export const SERVICE_TOKEN_AUDIENCE = "akonta-api";
export const DEFAULT_TTL_SECONDS = 60;

const ALGORITHM = "HS256";
const HKDF_INFO = "akonta service token v1";
/** Tolerated clock difference between the web and API hosts. */
const CLOCK_TOLERANCE_SECONDS = 5;

export interface ServiceTokenClaims {
  /** The Akonta user the call is made for. */
  readonly userId: string;
}

export type ServiceTokenErrorReason = "expired" | "invalid";

/** The token is missing, forged, expired or meant for someone else. */
export class ServiceTokenError extends Error {
  constructor(
    readonly reason: ServiceTokenErrorReason,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "ServiceTokenError";
  }
}

/**
 * Derives the 256-bit HMAC key from AUTH_SECRET.
 *
 * @throws Error when the secret is missing or too short to be a real secret.
 */
export function deriveServiceTokenKey(authSecret: string | undefined): Uint8Array {
  if (!authSecret || authSecret.length < 16) {
    throw new Error("AUTH_SECRET must be set (generate one with `openssl rand -base64 32`).");
  }
  return new Uint8Array(hkdfSync("sha256", authSecret, "", HKDF_INFO, 32));
}

export interface SignOptions {
  readonly ttlSeconds?: number;
  /** Injected for tests; defaults to now. */
  readonly now?: Date;
}

/** Mints a short-lived token for `userId`. */
export async function signServiceToken(
  claims: ServiceTokenClaims,
  key: Uint8Array,
  { ttlSeconds = DEFAULT_TTL_SECONDS, now = new Date() }: SignOptions = {},
): Promise<string> {
  if (!claims.userId) throw new Error("A service token needs a userId");
  const issuedAt = Math.floor(now.getTime() / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: ALGORITHM, typ: "JWT" })
    .setSubject(claims.userId)
    .setIssuer(SERVICE_TOKEN_ISSUER)
    .setAudience(SERVICE_TOKEN_AUDIENCE)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + ttlSeconds)
    .sign(key);
}

export interface VerifyOptions {
  /** Injected for tests; defaults to now. */
  readonly now?: Date;
}

/**
 * Verifies a token minted by {@link signServiceToken} and returns its claims.
 *
 * Only HS256 is accepted (so `alg: none` and algorithm-confusion tricks fail), and the
 * issuer, audience and expiry must all match.
 *
 * @throws ServiceTokenError with reason "expired" or "invalid".
 */
export async function verifyServiceToken(
  token: string,
  key: Uint8Array,
  { now }: VerifyOptions = {},
): Promise<ServiceTokenClaims> {
  try {
    const { payload } = await jwtVerify(token, key, {
      algorithms: [ALGORITHM],
      issuer: SERVICE_TOKEN_ISSUER,
      audience: SERVICE_TOKEN_AUDIENCE,
      requiredClaims: ["sub", "exp", "iat"],
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
      ...(now && { currentDate: now }),
    });
    if (!payload.sub) throw new ServiceTokenError("invalid", "Service token has no subject");
    return { userId: payload.sub };
  } catch (error) {
    if (error instanceof ServiceTokenError) throw error;
    if (error instanceof errors.JWTExpired) {
      throw new ServiceTokenError("expired", "Service token has expired", { cause: error });
    }
    throw new ServiceTokenError("invalid", "Service token is invalid", { cause: error });
  }
}
