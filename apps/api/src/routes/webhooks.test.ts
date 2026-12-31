import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestApi } from "../testing/app.js";
import { paystackWebhookUrl } from "./webhooks.js";
import { bearerFor } from "../testing/auth.js";
import { TEST_SECRET_KEY } from "../testing/paystack.js";
import { chargeSuccessEvent, signedDelivery } from "../testing/webhooks.js";
import { captureLogs } from "../testing/logs.js";
import type { Logger } from "../observability/logger.js";

const PATH = "/webhooks/paystack/biz_1";

afterEach(() => {
  vi.restoreAllMocks();
});

/** A test API where biz_1 has connected Paystack. */
async function connectedApi(logger?: Logger) {
  const api = createTestApi(logger && { logger });
  await api.connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });
  return api;
}

/** Posts the body as Paystack would. Sent as a string: supertest would re-encode a Buffer. */
function deliver(app: Parameters<typeof request>[0], path: string, rawBody: Buffer, signature?: string) {
  const req = request(app).post(path).set("Content-Type", "application/json");
  if (signature !== undefined) req.set("x-paystack-signature", signature);
  return req.send(rawBody.toString("utf8"));
}

describe("paystackWebhookUrl", () => {
  it("is the business's endpoint under the public URL", () => {
    expect(paystackWebhookUrl("https://api.akonta.dev", "cmabc123")).toBe(
      "https://api.akonta.dev/webhooks/paystack/cmabc123",
    );
  });

  it("encodes anything that is not URL-safe", () => {
    expect(paystackWebhookUrl("https://api.akonta.dev", "a/b c")).toBe(
      "https://api.akonta.dev/webhooks/paystack/a%2Fb%20c",
    );
  });
});

describe("POST /webhooks/paystack/:businessId", () => {
  it("returns 200 and stores a signed event", async () => {
    const { app, events } = await connectedApi();
    const { rawBody, signature } = signedDelivery(chargeSuccessEvent());

    const response = await deliver(app, PATH, rawBody, signature);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ received: true, duplicate: false });
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]?.rawBody).toBe(rawBody.toString("utf8"));
  });

  it("verifies the exact bytes, whitespace and all", async () => {
    const { app, events } = await connectedApi();
    const pretty = JSON.stringify(chargeSuccessEvent(), null, 2);
    const { rawBody, signature } = signedDelivery(pretty);

    const response = await deliver(app, PATH, rawBody, signature);

    expect(response.status).toBe(200);
    expect(events.rows[0]?.rawBody).toBe(pretty);
  });

  it("queues the stored event for posting before answering", async () => {
    const { app, events, queue } = await connectedApi();
    const { rawBody, signature } = signedDelivery(chargeSuccessEvent());

    await deliver(app, PATH, rawBody, signature);

    expect(queue.eventIds).toEqual([events.rows[0]?.id]);
  });

  it("returns 500 when the event cannot be queued, so Paystack retries", async () => {
    const { app, queue } = await connectedApi();
    queue.failWith = new Error("Redis is down");
    const { rawBody, signature } = signedDelivery(chargeSuccessEvent());

    const response = await deliver(app, PATH, rawBody, signature);

    expect(response.status).toBe(500);
  });

  it("returns 200 with duplicate: true for a retry, and stores nothing new", async () => {
    const { app, events } = await connectedApi();
    const { rawBody, signature } = signedDelivery(chargeSuccessEvent());

    await deliver(app, PATH, rawBody, signature);
    const retry = await deliver(app, PATH, rawBody, signature);

    expect(retry.status).toBe(200);
    expect(retry.body).toEqual({ received: true, duplicate: true });
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]?.deliveryCount).toBe(2);
  });

  it("verifies the signature even when the Content-Type is missing", async () => {
    const { app, events } = await connectedApi();
    const { rawBody, signature } = signedDelivery(chargeSuccessEvent());

    const response = await request(app)
      .post(PATH)
      .set("x-paystack-signature", signature)
      .set("Content-Type", "")
      .send(rawBody.toString("utf8"));

    expect(response.status).toBe(200);
    expect(events.rows).toHaveLength(1);
  });

  it("needs no service token", async () => {
    const { app } = await connectedApi();
    const { rawBody, signature } = signedDelivery(chargeSuccessEvent());
    const response = await deliver(app, PATH, rawBody, signature);
    expect(response.status).toBe(200);
  });

  describe("refused deliveries", () => {
    it("logs which rule refused a delivery, for which business, without the body or signature", async () => {
      const { logger, lines } = captureLogs();
      const { app } = await connectedApi(logger);
      const { rawBody } = signedDelivery(chargeSuccessEvent());

      await deliver(app, PATH, rawBody, "f".repeat(128));

      expect(lines).toContainEqual(
        expect.objectContaining({ level: "warn", businessId: "biz_1", code: "SIGNATURE_INVALID", msg: "Rejected Paystack webhook" }),
      );
      expect(JSON.stringify(lines)).not.toContain("f".repeat(128));
      expect(JSON.stringify(lines)).not.toContain(rawBody.toString("utf8"));
    });

    it("returns 401 without a signature", async () => {
      const { app, events } = await connectedApi();
      const { rawBody } = signedDelivery(chargeSuccessEvent());

      const response = await deliver(app, PATH, rawBody);

      expect(response.status).toBe(401);
      expect(response.body).toEqual({ error: { code: "SIGNATURE_INVALID", message: "Webhook rejected." } });
      expect(events.rows).toHaveLength(0);
    });

    it("returns 401 for a tampered body", async () => {
      const { app, events } = await connectedApi();
      const { signature } = signedDelivery(chargeSuccessEvent());
      const forged = Buffer.from(JSON.stringify(chargeSuccessEvent({ amount: 999_999 })));

      const response = await deliver(app, PATH, forged, signature);

      expect(response.status).toBe(401);
      expect(events.rows).toHaveLength(0);
    });

    it("returns 401 for an empty body", async () => {
      const { app } = await connectedApi();
      const response = await request(app).post(PATH).set("x-paystack-signature", "ab".repeat(64));
      expect(response.status).toBe(401);
    });

    it("returns 400 for a signed body that is not a Paystack event", async () => {
      const { app, events } = await connectedApi();
      const { rawBody, signature } = signedDelivery({ event: "nope", data: {} });

      const response = await deliver(app, PATH, rawBody, signature);

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("MALFORMED_EVENT");
      expect(events.rows).toHaveLength(0);
    });

    it("returns 422 for an event started by another business", async () => {
      const { app, events } = await connectedApi();
      const { rawBody, signature } = signedDelivery(
        chargeSuccessEvent({ metadata: { akonta_business_id: "biz_2" } }),
      );

      const response = await deliver(app, PATH, rawBody, signature);

      expect(response.status).toBe(422);
      expect(response.body.error.code).toBe("BUSINESS_MISMATCH");
      expect(events.rows).toHaveLength(0);
    });

    it("returns 404 for a business that has not connected Paystack", async () => {
      const { app } = await connectedApi();
      const { rawBody, signature } = signedDelivery(chargeSuccessEvent());

      const response = await deliver(app, "/webhooks/paystack/biz_2", rawBody, signature);

      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe("PAYSTACK_NOT_CONNECTED");
    });

    it("returns 404 for a business id that cannot exist", async () => {
      const { app } = await connectedApi();
      const { rawBody, signature } = signedDelivery(chargeSuccessEvent());

      const response = await deliver(app, `/webhooks/paystack/${"x".repeat(65)}`, rawBody, signature);

      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe("NOT_FOUND");
    });

    it("returns 413 for a body over the limit, before verifying anything", async () => {
      const { app, events } = await connectedApi();
      const huge = chargeSuccessEvent({ note: "x".repeat(300 * 1024) });
      const { rawBody, signature } = signedDelivery(huge);

      const response = await deliver(app, PATH, rawBody, signature);

      expect(response.status).toBe(413);
      expect(response.body.error.code).toBe("PAYLOAD_TOO_LARGE");
      expect(events.rows).toHaveLength(0);
    });

    it("returns 404 for other methods and paths under /webhooks", async () => {
      const { app } = await connectedApi();
      expect((await request(app).get(PATH)).status).toBe(404);
      expect((await request(app).post("/webhooks/stripe/biz_1")).status).toBe(404);
    });
  });

  it("returns 500 when the event cannot be stored, so Paystack retries", async () => {
    const { app, events } = await connectedApi();
    vi.spyOn(events, "record").mockRejectedValueOnce(new Error("connection refused"));
    const { rawBody, signature } = signedDelivery(chargeSuccessEvent());

    const response = await deliver(app, PATH, rawBody, signature);

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL_ERROR");
    expect(JSON.stringify(response.body)).not.toContain("connection refused");
  });

  it("leaves JSON parsing in place for the rest of the API", async () => {
    const { app } = await connectedApi();
    const response = await request(app)
      .post("/v1/payments/initialize")
      .set("Authorization", await bearerFor("owner"))
      .set("Content-Type", "application/json")
      .send("{bad json");
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("MALFORMED_BODY");
  });
});

describe("webhook rate limit", () => {
  async function limitedApi(limit: number) {
    const api = createTestApi({ webhookRateLimit: { limit, windowMs: 60_000 } });
    await api.connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });
    return api;
  }

  it("refuses deliveries over the limit with 429 and Retry-After, before verifying or storing them", async () => {
    const { app, events } = await limitedApi(2);
    for (const reference of ["ref_1", "ref_2"]) {
      const { rawBody, signature } = signedDelivery(chargeSuccessEvent({ reference, id: reference === "ref_1" ? 1 : 2 }));
      expect((await deliver(app, PATH, rawBody, signature)).status).toBe(200);
    }
    const record = vi.spyOn(events, "record");
    const { rawBody, signature } = signedDelivery(chargeSuccessEvent({ reference: "ref_3" }));

    const refused = await deliver(app, PATH, rawBody, signature);

    expect(refused.status).toBe(429);
    expect(refused.get("Retry-After")).toMatch(/^\d+$/);
    expect(refused.body).toEqual({ error: { code: "RATE_LIMITED", message: "Too many webhook deliveries. Try again later." } });
    expect(record).not.toHaveBeenCalled();
    expect(events.rows).toHaveLength(2);
  });

  it("counts junk against the URL too, so a flood cannot bypass the limit with bad signatures", async () => {
    const { app } = await limitedApi(2);
    const { rawBody, signature } = signedDelivery(chargeSuccessEvent());
    expect((await deliver(app, PATH, rawBody, "0".repeat(128))).status).toBe(401);
    expect((await deliver(app, PATH, rawBody, "0".repeat(128))).status).toBe(401);
    expect((await deliver(app, PATH, rawBody, signature)).status).toBe(429);
  });

  it("limits each business's URL separately", async () => {
    const { app, connections } = await limitedApi(1);
    await connections.connect("biz_2", { secretKey: TEST_SECRET_KEY });
    const { rawBody, signature } = signedDelivery(chargeSuccessEvent());
    expect((await deliver(app, PATH, rawBody, signature)).status).toBe(200);
    expect((await deliver(app, PATH, rawBody, signature)).status).toBe(429);
    const other = signedDelivery(chargeSuccessEvent({ reference: "ref_other" }));
    expect((await deliver(app, "/webhooks/paystack/biz_2", other.rawBody, other.signature)).status).not.toBe(429);
  });

  it("leaves business ids that cannot exist to the 404, uncounted", async () => {
    const { app } = await limitedApi(1);
    const { rawBody, signature } = signedDelivery(chargeSuccessEvent());
    for (let i = 0; i < 3; i++) {
      const response = await deliver(app, "/webhooks/paystack/not%20an%20id", rawBody, signature);
      expect(response.status).toBe(404);
      expect(response.get("RateLimit-Limit")).toBeUndefined();
    }
  });
});
