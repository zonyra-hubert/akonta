import { describe, expect, it, vi } from "vitest";
import { createPaystackClient, type PaystackClientOptions } from "./client.js";
import { PaystackError } from "./errors.js";

const SECRET = "sk_test_0123456789abcdef0123456789abcdef01234567";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** A fetch double that records each call and answers with the given response. */
function fakeFetch(respond: () => Response | Promise<Response>) {
  return vi.fn<typeof fetch>(async () => respond());
}

function clientWith(fetchImpl: typeof fetch, overrides: Partial<PaystackClientOptions> = {}) {
  return createPaystackClient({ secretKey: SECRET, fetch: fetchImpl, ...overrides });
}

const validInput = {
  email: "ama@example.com",
  amountPesewas: 2_500,
  reference: "akt-abc123def456",
};

const initializeOk = {
  status: true,
  message: "Authorization URL created",
  data: {
    authorization_url: "https://checkout.paystack.com/abc123",
    access_code: "abc123",
    reference: "akt-abc123def456",
  },
};

async function captureError(promise: Promise<unknown>): Promise<PaystackError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof PaystackError) return error;
    throw error;
  }
  throw new Error("expected the promise to reject");
}

describe("initializeTransaction", () => {
  it("posts the amount in pesewas with the secret key and returns the checkout URL", async () => {
    const fetchImpl = fakeFetch(() => jsonResponse(200, initializeOk));
    const result = await clientWith(fetchImpl).initializeTransaction({
      ...validInput,
      callbackUrl: "http://localhost:3000/dashboard",
      metadata: { paymentId: "pay_1" },
    });

    expect(result).toEqual({
      authorizationUrl: "https://checkout.paystack.com/abc123",
      accessCode: "abc123",
      reference: "akt-abc123def456",
    });

    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("https://api.paystack.co/transaction/initialize");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toMatchObject({
      Authorization: `Bearer ${SECRET}`,
      "Content-Type": "application/json",
    });
    expect(JSON.parse(init?.body as string)).toEqual({
      email: "ama@example.com",
      amount: 2_500,
      reference: "akt-abc123def456",
      currency: "GHS",
      callback_url: "http://localhost:3000/dashboard",
      metadata: { paymentId: "pay_1" },
    });
  });

  it("omits optional fields that were not given", async () => {
    const fetchImpl = fakeFetch(() => jsonResponse(200, initializeOk));
    await clientWith(fetchImpl).initializeTransaction(validInput);
    const body = JSON.parse(fetchImpl.mock.calls[0]![1]?.body as string);
    expect(body).not.toHaveProperty("callback_url");
    expect(body).not.toHaveProperty("metadata");
  });

  it("honours a custom base URL without doubling slashes", async () => {
    const fetchImpl = fakeFetch(() => jsonResponse(200, initializeOk));
    await clientWith(fetchImpl, { baseUrl: "http://stub.local/" }).initializeTransaction(validInput);
    expect(fetchImpl.mock.calls[0]![0]).toBe("http://stub.local/transaction/initialize");
  });

  it.each([
    ["a fractional amount", { amountPesewas: 10.5 }],
    ["a zero amount", { amountPesewas: 0 }],
    ["an amount past the INTEGER column", { amountPesewas: 2_147_483_648 }],
    ["a bad email", { email: "not-an-email" }],
    ["a reference with spaces", { reference: "akt abc 123" }],
    ["a reference with underscores, which Paystack refuses", { reference: "akt_abc_123" }],
    ["a javascript: callback", { callbackUrl: "javascript:alert(1)" }],
  ])("rejects %s without calling Paystack", async (_label, patch) => {
    const fetchImpl = fakeFetch(() => jsonResponse(200, initializeOk));
    const error = await captureError(
      clientWith(fetchImpl).initializeTransaction({ ...validInput, ...patch }),
    );
    expect(error.code).toBe("INVALID_REQUEST");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("fetchBalances", () => {
  it("GETs /balance and returns each currency's balance", async () => {
    const fetchImpl = fakeFetch(() =>
      jsonResponse(200, {
        status: true,
        message: "Balances retrieved",
        data: [{ currency: "GHS", balance: 123_456 }],
      }),
    );
    await expect(clientWith(fetchImpl).fetchBalances()).resolves.toEqual([
      { currency: "GHS", balance: 123_456 },
    ]);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("https://api.paystack.co/balance");
    expect(init?.method).toBe("GET");
    expect(init?.body).toBeUndefined();
    expect(init?.headers).not.toHaveProperty("Content-Type");
  });
});

describe("error mapping", () => {
  it("maps 401 to AUTHENTICATION_FAILED with Paystack's message", async () => {
    const fetchImpl = fakeFetch(() =>
      jsonResponse(401, { status: false, message: "Invalid key" }),
    );
    const error = await captureError(clientWith(fetchImpl).fetchBalances());
    expect(error).toMatchObject({ code: "AUTHENTICATION_FAILED", status: 401, message: "Invalid key" });
    expect(error.retryable).toBe(false);
  });

  it("maps other 4xx to REQUEST_REJECTED", async () => {
    const fetchImpl = fakeFetch(() =>
      jsonResponse(400, { status: false, message: "Duplicate Transaction Reference" }),
    );
    const error = await captureError(clientWith(fetchImpl).initializeTransaction(validInput));
    expect(error).toMatchObject({ code: "REQUEST_REJECTED", status: 400 });
  });

  it.each([500, 502, 429])("maps HTTP %i to a retryable UNAVAILABLE", async (status) => {
    const fetchImpl = fakeFetch(() => new Response("<html>Bad gateway</html>", { status }));
    const error = await captureError(clientWith(fetchImpl).fetchBalances());
    expect(error).toMatchObject({ code: "UNAVAILABLE", status, message: `Paystack returned HTTP ${status}` });
    expect(error.retryable).toBe(true);
  });

  it("maps a network failure to UNAVAILABLE and keeps the cause", async () => {
    const cause = new TypeError("fetch failed");
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw cause;
    });
    const error = await captureError(clientWith(fetchImpl).fetchBalances());
    expect(error).toMatchObject({ code: "UNAVAILABLE", message: "Could not reach Paystack" });
    expect(error.cause).toBe(cause);
  });

  it("aborts slow requests after the timeout", async () => {
    // Never resolves on its own; only the abort signal ends it.
    const fetchImpl = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    const error = await captureError(clientWith(fetchImpl, { timeoutMs: 20 }).fetchBalances());
    expect(error).toMatchObject({ code: "UNAVAILABLE", message: "Paystack did not answer within 20 ms" });
  });

  it("rejects a 200 whose body does not match the documented shape", async () => {
    const fetchImpl = fakeFetch(() =>
      jsonResponse(200, { status: true, message: "ok", data: { authorization_url: "nope" } }),
    );
    const error = await captureError(clientWith(fetchImpl).initializeTransaction(validInput));
    expect(error).toMatchObject({ code: "INVALID_RESPONSE", status: 200 });
  });

  it("rejects a 200 that reports status false", async () => {
    const fetchImpl = fakeFetch(() => jsonResponse(200, { status: false, message: "nope" }));
    const error = await captureError(clientWith(fetchImpl).fetchBalances());
    expect(error.code).toBe("INVALID_RESPONSE");
  });
});
