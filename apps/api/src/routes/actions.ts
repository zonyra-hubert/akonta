import { Router, type ErrorRequestHandler } from "express";
import { ActionError, type ActionErrorCode, type AgentActions } from "../actions/agent-actions.js";
import { businessAuth } from "../auth/authenticate.js";
import { HttpError } from "../http/errors.js";

/** Action ids are cuids; anything else cannot be one, so it is refused before any query. */
const ACTION_ID = /^[a-z0-9_]{1,50}$/i;

/**
 * `/v1/actions`: the owner's decisions on changes the agent proposed in chat. This is the only
 * way a proposal is ever carried out; the agent itself has no route to it.
 *
 * - `POST /:actionId/approve` carries the action out, at most once, and returns `200 { action }`
 *   with `state` `executed`, or `failed` and a `failureReason` when it could no longer be done.
 * - `POST /:actionId/decline` returns `200 { action }` with `state` `declined`.
 *
 * Errors: 404 `ACTION_NOT_FOUND` (also for another business's action), 409
 * `ACTION_ALREADY_DECIDED` and 410 `ACTION_EXPIRED`, the last two with the action as it stands in
 * `details.action`.
 */
export function createActionsRouter(actions: AgentActions): Router {
  const router = Router();

  router.post("/:actionId/approve", async (req, res) => {
    const { businessId } = businessAuth(res);
    res.json({ action: await actions.approve(businessId, actionIdFrom(req.params.actionId)) });
  });

  router.post("/:actionId/decline", async (req, res) => {
    const { businessId } = businessAuth(res);
    res.json({ action: await actions.decline(businessId, actionIdFrom(req.params.actionId)) });
  });

  router.use(actionErrorMapper);
  return router;
}

function actionIdFrom(value: string): string {
  if (!ACTION_ID.test(value)) throw new ActionError("ACTION_NOT_FOUND", "That action does not exist.");
  return value;
}

const ERROR_STATUS: Readonly<Record<ActionErrorCode, number>> = {
  ACTION_NOT_FOUND: 404,
  ACTION_ALREADY_DECIDED: 409,
  ACTION_EXPIRED: 410,
};

const actionErrorMapper: ErrorRequestHandler = (error, _req, _res, next) => {
  if (!(error instanceof ActionError)) {
    next(error);
    return;
  }
  next(new HttpError(ERROR_STATUS[error.code], error.code, error.message, error.action && { action: error.action }));
};
