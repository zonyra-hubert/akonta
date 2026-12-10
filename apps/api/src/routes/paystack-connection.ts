import { Router } from "express";
import { businessAuth } from "../auth/authenticate.js";
import { HttpError, parseOrThrow } from "../http/errors.js";
import { connectPaystackSchema, type PaystackConnections } from "../paystack/connection-service.js";
import { paystackErrorMapper } from "../paystack/http.js";

/**
 * `/v1/paystack/connection`: the signed-in business's Paystack keys.
 *
 * - `GET` reports the connection (or null) without ever returning the secret key.
 * - `PUT { secretKey, publicKey? }` verifies the keys with Paystack and stores them.
 * - `DELETE` forgets the keys.
 */
export function createPaystackConnectionRouter(connections: PaystackConnections): Router {
  const router = Router();

  router.get("/", async (_req, res) => {
    const { businessId } = businessAuth(res);
    res.json({ connection: await connections.status(businessId) });
  });

  router.put("/", async (req, res) => {
    const { businessId } = businessAuth(res);
    const input = parseOrThrow(connectPaystackSchema, req.body);
    res.json({ connection: await connections.connect(businessId, input) });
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
