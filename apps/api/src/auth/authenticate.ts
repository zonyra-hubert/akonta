import { ServiceTokenError, verifyServiceToken } from "@akonta/service-auth";
import type { RequestHandler, Response } from "express";
import { HttpError } from "../http/errors.js";

/** Who is calling, established by {@link requireUser}. */
export interface AuthContext {
  readonly userId: string;
  /** Null until the user has finished onboarding. */
  readonly businessId: string | null;
}

/** An {@link AuthContext} for a user who has a business; set by {@link requireBusiness}. */
export interface BusinessAuthContext extends AuthContext {
  readonly businessId: string;
}

declare global {
  // Express's own augmentation point: types res.locals.auth in every handler.
  namespace Express {
    interface Locals {
      auth?: AuthContext;
    }
  }
}

/** The slice of the user table authentication needs. A port, so tests can fake it. */
export interface UserLookup {
  findUser(userId: string): Promise<AuthUser | null>;
}

export interface AuthUser {
  readonly id: string;
  readonly businessId: string | null;
}

export interface RequireUserOptions {
  /** HMAC key from deriveServiceTokenKey(AUTH_SECRET). */
  readonly key: Uint8Array;
  readonly users: UserLookup;
}

const BEARER = /^Bearer ([A-Za-z0-9._~+/=-]+)$/;

/**
 * Accepts requests that carry a valid service token for a user who still exists, and
 * stores the caller in `res.locals.auth`. The user is loaded fresh on every request, so a
 * deleted account cannot keep using a token minted a moment earlier.
 */
export function requireUser({ key, users }: RequireUserOptions): RequestHandler {
  return async (req, res, next) => {
    const match = BEARER.exec(req.get("authorization") ?? "");
    if (!match) {
      throw new HttpError(401, "UNAUTHENTICATED", "Missing bearer token.");
    }

    let userId: string;
    try {
      ({ userId } = await verifyServiceToken(match[1]!, key));
    } catch (error) {
      if (!(error instanceof ServiceTokenError)) throw error;
      throw new HttpError(
        401,
        error.reason === "expired" ? "TOKEN_EXPIRED" : "UNAUTHENTICATED",
        error.reason === "expired" ? "The token has expired." : "The token is invalid.",
      );
    }

    const user = await users.findUser(userId);
    if (!user) throw new HttpError(401, "UNAUTHENTICATED", "The token's user no longer exists.");

    res.locals.auth = { userId: user.id, businessId: user.businessId };
    next();
  };
}

/** Runs after {@link requireUser}; rejects users who have not set up a business yet. */
export const requireBusiness: RequestHandler = (_req, res, next) => {
  const auth = res.locals.auth;
  if (!auth) throw new Error("requireBusiness must run after requireUser");
  if (!auth.businessId) {
    throw new HttpError(403, "ONBOARDING_REQUIRED", "Set up your business first.");
  }
  next();
};

/**
 * The authenticated business caller. Use inside handlers mounted behind
 * {@link requireUser} and {@link requireBusiness}.
 */
export function businessAuth(res: Response): BusinessAuthContext {
  const auth = res.locals.auth;
  if (!auth?.businessId) throw new Error("businessAuth used on a route without requireBusiness");
  return { userId: auth.userId, businessId: auth.businessId };
}
