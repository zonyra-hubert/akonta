import type { IncomingMessage } from "node:http";
import {
  PaystackError,
  createPaystackClient,
  parseChargeSuccess,
  parseWebhookEvent,
  verifyWebhookSignature,
} from "@akonta/paystack";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listen, readBody, sendJson, type RunningServer } from "./http.js";
import { CONTROL_PREFIX, paystackFee, startFakePaystack, type RunningFakePaystack } from "./paystack.js";

// The API's own Paystack client is the other side of every test here: if the fake and the
// client disagree about the protocol, these fail before a browser ever starts.

const SECRET_KEY = "sk_test_0123456789abcdef0123456789abcdef01234567";
const OTHER_KEY = "sk_test_fedcba9876543210fedcba9876543210fedcba98";

interface ReceivedWebhook {
  readonly body: string;
  readonly signature: string | undefined;
}

let fake: RunningFakePaystack;
let receiver: RunningServer;
let received: ReceivedWebhook[];
let receiverStatus: number;

beforeEach(async () => {
  fake = await startFakePaystack({ secretKeys: [SECRET_KEY, OTHER_KEY] });
  received = [];
  receiverStatus = 200;
  receiver = await listen(async (req: IncomingMessage, res) => {
    received.push({ body: await readBody(req), signature: req.headers["x-paystack-signature"] as string | undefined });
    sendJson(res, receiverStatus, { received: receiverStatus === 200 });
  });
});

afterEach(async () => {
  await Promise.all([fake.close(), receiver.close()]);
});

const client = (secretKey = SECRET_KEY) => createPaystackClient({ secretKey, baseUrl: fake.url });

async function setWebhookUrl(secretKey: string, url: string): Promise<Response> {
  return fetch(`${fake.url}${CONTROL_PREFIX}/webhook-url`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ secretKey, url }),
  });
}

async function startTransaction(reference = "akp-e2e-0001", callbackUrl = "http://localhost:3000/dashboard") {
  return client().initializeTransaction({
    email: "ama@example.com",
    amountPesewas: 15_000,
    reference,
    callbackUrl,
    metadata: { akonta_business_id: "biz_123" },
  });
}

/** Presses Pay on the checkout page, without following the redirect. */
async function pay(checkoutUrl: string): Promise<Response> {
  return fetch(`${checkoutUrl}/pay`, { method: "POST", redirect: "manual" });
}

describe("key checks", () => {
  it("reads balances for a key it knows", async () => {
    await expect(client().fetchBalances()).resolves.toEqual([{ currency: "GHS", balance: 0 }]);
  });

  it("answers an unknown key with the 401 the client maps to AUTHENTICATION_FAILED", async () => {
    const error = await client("sk_test_000000000000000000000000000000000000dead")
      .fetchBalances()
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PaystackError);
    expect(error).toMatchObject({ code: "AUTHENTICATION_FAILED", status: 401, message: "Invalid key" });
  });
});

describe("transaction initialise", () => {
  it("returns a checkout link on its own origin and keeps the transaction", async () => {
    const started = await startTransaction();
    expect(started.reference).toBe("akp-e2e-0001");
    expect(started.authorizationUrl).toBe(`${fake.url}/checkout/${started.accessCode}`);
    expect(fake.paystack.transactions()).toEqual([
      expect.objectContaining({
        reference: "akp-e2e-0001",
        secretKey: SECRET_KEY,
        amountPesewas: 15_000,
        currency: "GHS",
        metadata: { akonta_business_id: "biz_123" },
        paidAt: null,
      }),
    ]);
  });

  it("refuses a reference it has seen, as Paystack does", async () => {
    await startTransaction();
    await expect(startTransaction()).rejects.toMatchObject({
      code: "REQUEST_REJECTED",
      message: "Duplicate Transaction Reference",
    });
  });

  it("refuses bodies Paystack would refuse", async () => {
    const post = (body: unknown) =>
      fetch(`${fake.url}/transaction/initialize`, {
        method: "POST",
        headers: { authorization: `Bearer ${SECRET_KEY}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const base = { email: "ama@example.com", amount: 100, reference: "akp-e2e-0002" };
    for (const [body, message] of [
      [{ ...base, amount: 1.5 }, "Invalid Amount Sent"],
      [{ ...base, email: "nope" }, "Invalid Email Address Passed"],
      [{ ...base, currency: "NGN" }, "Currency not supported by merchant"],
      [{ ...base, reference: "has spaces" }, "Invalid reference"],
    ] as const) {
      const response = await post(body);
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({ status: false, message });
    }
    expect(fake.paystack.transactions()).toEqual([]);
  });
});

describe("checkout", () => {
  it("shows the amount in cedis and a Pay button", async () => {
    const { authorizationUrl } = await startTransaction();
    const page = await (await fetch(authorizationUrl)).text();
    expect(page).toContain("GHS 150.00");
    expect(page).toContain("ama@example.com");
    expect(page).toMatch(/<button type="submit">Pay GHS 150\.00<\/button>/);
  });

  it("404s a checkout code it never issued", async () => {
    expect((await fetch(`${fake.url}/checkout/0123abcd`)).status).toBe(404);
  });

  it("delivers a charge.success the API can verify and book, then returns the payer", async () => {
    await setWebhookUrl(SECRET_KEY, `${receiver.url}/webhooks/paystack/biz_123`);
    const { authorizationUrl } = await startTransaction();

    const response = await pay(authorizationUrl);

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/dashboard?trxref=akp-e2e-0001&reference=akp-e2e-0001",
    );
    expect(received).toHaveLength(1);
    const [{ body, signature }] = received as [ReceivedWebhook];
    expect(verifyWebhookSignature(Buffer.from(body), signature, SECRET_KEY)).toBe(true);
    expect(verifyWebhookSignature(Buffer.from(body), signature, OTHER_KEY)).toBe(false);

    const event = parseWebhookEvent(body);
    expect(event).toMatchObject({ ok: true, event: { event: "charge.success", data: { domain: "test" } } });
    expect(parseChargeSuccess(JSON.parse(body))).toEqual({
      ok: true,
      charge: expect.objectContaining({
        reference: "akp-e2e-0001",
        amountPesewas: 15_000,
        feesPesewas: 293,
        currency: "GHS",
        channel: "card",
        customerEmail: "ama@example.com",
        mode: "test",
      }),
    });
    expect(JSON.parse(body).data.metadata).toEqual({ akonta_business_id: "biz_123" });
  });

  it("never charges a reference twice: paying again only repeats the redirect", async () => {
    await setWebhookUrl(SECRET_KEY, receiver.url);
    const { authorizationUrl } = await startTransaction();
    await pay(authorizationUrl);
    const again = await pay(authorizationUrl);
    expect(again.status).toBe(303);
    expect(received).toHaveLength(1);
  });

  it("fails visibly when no webhook URL is set, without marking the payment paid", async () => {
    const { authorizationUrl } = await startTransaction();
    const response = await pay(authorizationUrl);
    expect(response.status).toBe(409);
    expect(await response.text()).toContain("No webhook URL is set");
    expect(fake.paystack.transactions()[0]?.paidAt).toBeNull();
  });

  it("shows the merchant's refusal when the webhook is not accepted", async () => {
    receiverStatus = 401;
    await setWebhookUrl(SECRET_KEY, receiver.url);
    const { authorizationUrl } = await startTransaction();
    const response = await pay(authorizationUrl);
    expect(response.status).toBe(502);
    expect(await response.text()).toContain("The webhook was refused: 401");
  });
});

describe("webhook URL setting", () => {
  it("is kept per integration", async () => {
    expect((await setWebhookUrl(OTHER_KEY, "http://127.0.0.1:4000/webhooks/paystack/b2")).status).toBe(200);
    expect(fake.paystack.webhookUrlFor(OTHER_KEY)).toBe("http://127.0.0.1:4000/webhooks/paystack/b2");
    expect(fake.paystack.webhookUrlFor(SECRET_KEY)).toBeNull();
  });

  it("refuses unknown keys and non-URLs", async () => {
    expect((await setWebhookUrl("sk_test_unknown", receiver.url)).status).toBe(404);
    expect((await setWebhookUrl(SECRET_KEY, "not a url")).status).toBe(400);
  });
});

describe("paystackFee", () => {
  it("charges 1.95%, rounded to the nearest pesewa", () => {
    expect(paystackFee(15_000)).toBe(293); // 292.5 rounds up
    expect(paystackFee(10_000)).toBe(195);
    expect(paystackFee(1)).toBe(0);
  });
});
