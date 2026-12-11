import { Router } from "express";
import { businessAuth } from "../auth/authenticate.js";
import { HttpError, parseOrThrow } from "../http/errors.js";
import {
  connectPaystackSchema,
  type ConnectionView,
  type PaystackConnections,
} from "../paystack/connection-service.js";
import { paystackErrorMapper } from "../paystack/http.js";
import { paystackWebhookUrl } from "./webhooks.js";

/**
 * `/v1/paystack/connection`: the signed-in business's Paystack keys.
 *
 * - `GET` reports the connection (or null) without ever returning the secret key, plus the
 *   `webhookUrl` the merchant must give Paystack so payments are confirmed.
 * - `PUT { secretKey, publicKey? }` verifies the keys with Paystack and stores them.
 * - `DELETE` forgets the keys.
 */
export function createPaystackConnectionRouter(connections: PaystackConnections, publicUrl: string): Router {
  const router = Router();
  const withWebhookUrl = (view: ConnectionView, businessId: string) => ({
    ...view,
    webhookUrl: paystackWebhookUrl(publicUrl, businessId),
  });

  router.get("/", async (_req, res) => {
    const { businessId } = businessAuth(res);
    const view = await connections.status(businessId);
    res.json({ connection: view && withWebhookUrl(view, businessId) });
  });

  router.put("/", async (req, res) => {
    const { businessId } = businessAuth(res);
    const input = parseOrThrow(connectPaystackSchema, req.body);
    res.json({ connection: withWebhookUrl(await connections.connect(businessId, input), businessId) });
  });

  router.delete("/", async (_req, res) => {
    const { businessId } = businessAuth(res);
    if (!(await connections.disconnect(businessId))) {
      throw new HttpError(404, "PAYSTACK_NOT_CONNECTED", "Paystack is not connected.");
    }
    res.status(204).end();
  });

  router.use(paystackErrorMapper);
  return router;
}
