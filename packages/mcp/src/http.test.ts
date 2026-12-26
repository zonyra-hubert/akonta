import { describe, expect, it } from "vitest";
import { z } from "zod";
import { PaystackError } from "./errors.js";
import { createRequester } from "./http.js";
import { callAt, fakeFetch, jsonResponse } from "./testing/fake-fetch.js";

const SECRET = "sk_test_0123456789abcdef0123456789abcdef01234567";
const dataSchema = z.object({ data: z.object({ id: z.number() }) });

function requesterWith(fetchImpl: typeof fetch, timeoutMs = 1_000) {
  return createRequester({ secretKey: SECRET, baseUrl: "https://api.example.com/", timeoutMs, fetch: fetchImpl });
}

async function captureError(promise: Promise<unknown>): Promise<PaystackError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof PaystackError) return error;
    throw error;
  }
  throw new Error("expected the promise to reject");
}

describe("createRequester", () => {
  it("sends an authenticated GET and returns the validated envelope", async () => {
    const fetchMock = fakeFetch(() => jsonResponse(200, { status: true, message: "ok", data: { id: 7 } }));
    const result = await requesterWith(fetchMock)("/transaction/7", {}, dataSchema);

    expect(result).toEqual({ data: { id: 7 } });
    const { url, init } = callAt(fetchMock);
    expect(url.href).toBe("https://api.example.com/transaction/7");
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
    expect(new Headers(init.headers).get("Authorization")).toBe(`Bearer ${SECRET}`);
  });

  it("builds the query string, leaving out undefined values", async () => {
    const fetchMock = fakeFetch(() => jsonResponse(200, { status: true, data: { id: 1 } }));
    await requesterWith(fetchMock)("/transaction", { page: 2, status: "success", customer: undefined }, dataSchema);

    const { url } = callAt(fetchMock);
    expect(Object.fromEntries(url.searchParams)).toEqual({ page: "2", status: "success" });
  });

  it.each([
    [401, "AUTHENTICATION_FAILED", false],
    [404, "NOT_FOUND", false],
    [400, "REQUEST_REJECTED", false],
    [429, "RATE_LIMITED", true],
    [502, "UNAVAILABLE", true],
  ] as const)("maps HTTP %i to %s", async (status, code, retryable) => {
    const fetchMock = fakeFetch(() => jsonResponse(status, { status: false, message: "Nope" }));
    const error = await captureError(requesterWith(fetchMock)("/x", {}, dataSchema));

    expect(error.code).toBe(code);
    expect(error.status).toBe(status);
    expect(error.retryable).toBe(retryable);
    expect(error.message).toBe("Nope");
  });

  it("falls back to the status when an error body is not Paystack's", async () => {
    const fetchMock = fakeFetch(() => new Response("<html>Bad gateway</html>", { status: 502 }));
    const error = await captureError(requesterWith(fetchMock)("/x", {}, dataSchema));
    expect(error.message).toBe("Paystack returned HTTP 502");
  });

  it("rejects a 200 whose envelope says status false", async () => {
    const fetchMock = fakeFetch(() => jsonResponse(200, { status: false, message: "odd", data: { id: 1 } }));
    expect((await captureError(requesterWith(fetchMock)("/x", {}, dataSchema))).code).toBe("INVALID_RESPONSE");
  });

  it("rejects data that does not match the schema", async () => {
    const fetchMock = fakeFetch(() => jsonResponse(200, { status: true, data: { id: "seven" } }));
    expect((await captureError(requesterWith(fetchMock)("/x", {}, dataSchema))).code).toBe("INVALID_RESPONSE");
  });

  it("rejects a body that is not JSON", async () => {
    const fetchMock = fakeFetch(() => new Response("not json", { status: 200 }));
    expect((await captureError(requesterWith(fetchMock)("/x", {}, dataSchema))).code).toBe("INVALID_RESPONSE");
  });

  it("reports network failures as UNAVAILABLE", async () => {
    const fetchMock = fakeFetch(() => {
      throw new TypeError("fetch failed");
    });
    const error = await captureError(requesterWith(fetchMock)("/x", {}, dataSchema));
    expect(error.code).toBe("UNAVAILABLE");
    expect(error.message).toBe("Could not reach Paystack");
  });

  it("reports a timeout as UNAVAILABLE with the limit", async () => {
    const fetchMock = fakeFetch(() => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    });
    const error = await captureError(requesterWith(fetchMock, 1_500)("/x", {}, dataSchema));
    expect(error.code).toBe("UNAVAILABLE");
    expect(error.message).toContain("1500 ms");
  });

  it("never puts the secret key in an error message", async () => {
    const fetchMock = fakeFetch(() => jsonResponse(401, { status: false, message: "Invalid key" }));
    const error = await captureError(requesterWith(fetchMock)("/x", {}, dataSchema));
    expect(error.message).not.toContain(SECRET);
  });
});
