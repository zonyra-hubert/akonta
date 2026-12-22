import { deriveServiceTokenKey, verifyServiceToken } from "@akonta/service-auth";
import { describe, expect, it, vi } from "vitest";
import { ApiError, createApiClient } from "./client";

const tokenKey = deriveServiceTokenKey("web-tests-auth-secret-value");

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function clientAnswering(respond: () => Response) {
  const fetchImpl = vi.fn<typeof fetch>(async () => respond());
  const api = createApiClient({ baseUrl: "http://api.test/", tokenKey, fetch: fetchImpl }).forUser("user_1");
  return { api, fetchImpl };
}

async function apiErrorFrom(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error("expected an ApiError");
}

const connection = {
  mode: "test",
  secretKeyLast4: "4567",
  publicKey: null,
  connectedAt: "2026-12-10T10:00:00.000Z",
  webhookUrl: "http://api.test/webhooks/paystack/biz_1",
};

describe("createApiClient", () => {
  it("sends a fresh service token for the user", async () => {
    const { api, fetchImpl } = clientAnswering(() => jsonResponse(200, { connection: null }));
    await api.getPaystackConnection();

    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("http://api.test/v1/paystack/connection");
    const header = (init?.headers as Record<string, string>).Authorization!;
    expect(header).toMatch(/^Bearer /);
    await expect(verifyServiceToken(header.slice(7), tokenKey)).resolves.toEqual({ userId: "user_1" });
  });

  it("parses the connection, turning connectedAt into a Date", async () => {
    const { api } = clientAnswering(() => jsonResponse(200, { connection }));
    await expect(api.getPaystackConnection()).resolves.toEqual({
      ...connection,
      connectedAt: new Date(connection.connectedAt),
    });
  });

  it("PUTs keys as JSON to connect", async () => {
    const { api, fetchImpl } = clientAnswering(() => jsonResponse(200, { connection }));
    await api.connectPaystack({ secretKey: "sk_test_x" });
    const init = fetchImpl.mock.calls[0]![1]!;
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body as string)).toEqual({ secretKey: "sk_test_x" });
  });

  it("accepts an empty 204 when disconnecting", async () => {
    const { api, fetchImpl } = clientAnswering(() => new Response(null, { status: 204 }));
    await expect(api.disconnectPaystack()).resolves.toBeUndefined();
    expect(fetchImpl.mock.calls[0]![1]?.method).toBe("DELETE");
  });

  it("returns the initialised payment", async () => {
    const payment = {
      paymentId: "pay_1",
      reference: "akt-1",
      status: "pending",
      amountPesewas: 500,
      currency: "GHS",
      checkoutUrl: "https://checkout.paystack.com/abc",
      accessCode: "abc",
    };
    const { api } = clientAnswering(() => jsonResponse(201, { payment }));
    await expect(api.initializePayment({ amountPesewas: 500, email: "a@b.co" })).resolves.toEqual(payment);
  });

  it("creates a customer", async () => {
    const customer = { id: "cus_1", name: "Esi", email: null, phone: "0241234567" };
    const { api, fetchImpl } = clientAnswering(() => jsonResponse(201, { customer }));
    await expect(api.createCustomer({ name: "Esi", phone: "0241234567" })).resolves.toEqual(customer);
    expect(fetchImpl.mock.calls[0]![0]).toBe("http://api.test/v1/customers");
  });

  it("issues an invoice and keeps only what pages need", async () => {
    const invoice = { id: "inv_1", number: "INV-0001", status: "open", amountPesewas: 500 };
    const { api, fetchImpl } = clientAnswering(() => jsonResponse(201, { invoice: { ...invoice, dueDate: null } }));
    const input = { customerId: "cus_1", amountPesewas: 500, dueDate: "2026-12-31" };
    await expect(api.createInvoice(input)).resolves.toEqual(invoice);
    expect(JSON.parse(fetchImpl.mock.calls[0]![1]!.body as string)).toEqual(input);
  });

  it("asks for a payment link, escaping the invoice id", async () => {
    const paymentLink = {
      paymentId: "pay_1",
      reference: "akt-1",
      amountPesewas: 500,
      payerEmail: "esi@example.com",
      checkoutUrl: "https://checkout.paystack.com/abc",
    };
    const { api, fetchImpl } = clientAnswering(() => jsonResponse(200, { paymentLink }));
    await expect(api.createPaymentLink("inv/../1")).resolves.toEqual(paymentLink);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("http://api.test/v1/invoices/inv%2F..%2F1/payment-link");
    expect(init?.body).toBe("{}");
  });

  it("surfaces the API's error code, message and field errors", async () => {
    const { api } = clientAnswering(() =>
      jsonResponse(400, {
        error: {
          code: "VALIDATION_FAILED",
          message: "The request is invalid.",
          details: { formErrors: [], fieldErrors: { amountPesewas: ["Amount must be a whole number of pesewas."] } },
        },
      }),
    );
    const error = await apiErrorFrom(api.initializePayment({ amountPesewas: 1.5, email: "a@b.co" }));
    expect(error).toMatchObject({ status: 400, code: "VALIDATION_FAILED" });
    expect(error.fieldErrors).toEqual({ amountPesewas: ["Amount must be a whole number of pesewas."] });
  });

  it("reports a non-JSON error page as UNEXPECTED_RESPONSE", async () => {
    const { api } = clientAnswering(() => new Response("<html>502</html>", { status: 502 }));
    expect(await apiErrorFrom(api.getPaystackConnection())).toMatchObject({ status: 502, code: "UNEXPECTED_RESPONSE" });
  });

  it("reports a 200 with the wrong shape as UNEXPECTED_RESPONSE", async () => {
    const { api } = clientAnswering(() => jsonResponse(200, { connection: { mode: "sandbox" } }));
    expect((await apiErrorFrom(api.getPaystackConnection())).code).toBe("UNEXPECTED_RESPONSE");
  });

  it("reports an unreachable API as NETWORK_ERROR", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed");
    });
    const api = createApiClient({ baseUrl: "http://api.test", tokenKey, fetch: fetchImpl }).forUser("user_1");
    expect(await apiErrorFrom(api.getPaystackConnection())).toMatchObject({ status: 0, code: "NETWORK_ERROR" });
  });
});

describe("streamChat", () => {
  const MESSAGES = [{ role: "user", content: "Sales today?" }] as const;

  function ndjsonResponse(...events: unknown[]): Response {
    const body = events.map((event) => `${JSON.stringify(event)}\n`).join("");
    return new Response(body, { status: 200, headers: { "Content-Type": "application/x-ndjson" } });
  }

  async function collect<T>(events: AsyncIterable<T>): Promise<T[]> {
    const items: T[] = [];
    for await (const event of events) items.push(event);
    return items;
  }

  it("POSTs the conversation to the stream endpoint asking for NDJSON", async () => {
    const { api, fetchImpl } = clientAnswering(() => ndjsonResponse());
    await api.streamChat(MESSAGES);

    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("http://api.test/v1/chat/stream");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Accept).toBe("application/x-ndjson");
    expect(JSON.parse(init?.body as string)).toEqual({ messages: MESSAGES });
  });

  it("yields the validated events in order", async () => {
    const toolCall = { type: "tool-call", id: "t1", name: "get_revenue", input: { period: "today" } };
    const error = { type: "error", error: { code: "CHAT_TIMEOUT", message: "Too long." } };
    const { api } = clientAnswering(() => ndjsonResponse(toolCall, error));
    expect(await collect(await api.streamChat(MESSAGES))).toEqual([toolCall, error]);
  });

  it("rejects with the API's error when the question is refused before streaming", async () => {
    const { api } = clientAnswering(() =>
      jsonResponse(503, { error: { code: "CHAT_UNAVAILABLE", message: "Chat is not set up on this server yet." } }),
    );
    expect(await apiErrorFrom(api.streamChat(MESSAGES))).toMatchObject({ status: 503, code: "CHAT_UNAVAILABLE" });
  });

  it("reports an unreachable API as NETWORK_ERROR", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed");
    });
    const api = createApiClient({ baseUrl: "http://api.test", tokenKey, fetch: fetchImpl }).forUser("user_1");
    expect(await apiErrorFrom(api.streamChat(MESSAGES))).toMatchObject({ code: "NETWORK_ERROR" });
  });

  it("passes on the caller's abort signal", async () => {
    const { api, fetchImpl } = clientAnswering(() => ndjsonResponse());
    const caller = new AbortController();
    await api.streamChat(MESSAGES, { signal: caller.signal });

    const signal = fetchImpl.mock.calls[0]![1]!.signal!;
    expect(signal.aborted).toBe(false);
    caller.abort();
    expect(signal.aborted).toBe(true);
  });

  it("gives up after chatTimeoutMs", async () => {
    // AbortSignal.timeout runs on the real clock, so use a short real timeout.
    const fetchImpl = vi.fn<typeof fetch>(async () => ndjsonResponse());
    const api = createApiClient({ baseUrl: "http://api.test", tokenKey, fetch: fetchImpl, chatTimeoutMs: 20 });
    await api.forUser("user_1").streamChat(MESSAGES);
    const signal = fetchImpl.mock.calls[0]![1]!.signal!;
    await vi.waitFor(() => expect(signal.aborted).toBe(true));
  });

  describe("agent actions", () => {
    const executed = {
      id: "act_1",
      kind: "create_invoice",
      summary: "Invoice Kofi Boateng GHS 250.00",
      state: "executed",
      expiresAt: "2026-12-22T10:15:00.000Z",
      result: { invoiceId: "inv_2", invoiceNumber: "INV-0002", amountPesewas: 25_000 },
      failureReason: null,
    };

    it("POSTs an approval and parses the action", async () => {
      const { api, fetchImpl } = clientAnswering(() => jsonResponse(200, { action: executed }));
      await expect(api.approveAction("act_1")).resolves.toEqual(executed);
      const [url, init] = fetchImpl.mock.calls[0]!;
      expect(url).toBe("http://api.test/v1/actions/act_1/approve");
      expect(init?.method).toBe("POST");
    });

    it("POSTs a decline, escaping the id", async () => {
      const declined = { ...executed, state: "declined", result: null };
      const { api, fetchImpl } = clientAnswering(() => jsonResponse(200, { action: declined }));
      await expect(api.declineAction("act/1")).resolves.toEqual(declined);
      expect(fetchImpl.mock.calls[0]![0]).toBe("http://api.test/v1/actions/act%2F1/decline");
    });

    it("rejects an expired action with the API's error", async () => {
      const { api } = clientAnswering(() =>
        jsonResponse(410, { error: { code: "ACTION_EXPIRED", message: "This has expired, so it was not done." } }),
      );
      const error = await apiErrorFrom(api.approveAction("act_1"));
      expect(error).toMatchObject({ status: 410, code: "ACTION_EXPIRED", message: "This has expired, so it was not done." });
    });

    it("refuses a result it does not recognise", async () => {
      const { api } = clientAnswering(() => jsonResponse(200, { action: { ...executed, result: { secret: true } } }));
      expect(await apiErrorFrom(api.approveAction("act_1"))).toMatchObject({ code: "UNEXPECTED_RESPONSE" });
    });
  });
});
