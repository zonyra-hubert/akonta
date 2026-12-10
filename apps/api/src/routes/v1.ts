import { Router } from "express";
import { requireUser, type UserLookup } from "../auth/authenticate.js";

/** Everything the authenticated /v1 API needs. Injected so tests can use fakes. */
export interface V1Dependencies {
  /** HMAC key for verifying service tokens from the web app. */
  readonly serviceTokenKey: Uint8Array;
  readonly users: UserLookup;
}

/** The versioned API. Every route requires a service token from the web app. */
export function createV1Router(deps: V1Dependencies): Router {
  const router = Router();
  router.use(requireUser({ key: deps.serviceTokenKey, users: deps.users }));

  /** Who the API thinks is calling; handy for checking the web-to-API wiring. */
  router.get("/me", (_req, res) => {
    res.json({ user: res.locals.auth });
  });

  return router;
}
