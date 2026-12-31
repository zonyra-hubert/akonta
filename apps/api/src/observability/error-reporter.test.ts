import type { ErrorEvent } from "@sentry/node";
import { describe, expect, it } from "vitest";
import { createSentryReporter, noopReporter, scrubEvent } from "./error-reporter.js";

describe("scrubEvent", () => {
  it("keeps the method, the path and safe headers, and drops bodies, cookies, queries and secrets", () => {
    const event = scrubEvent({
      type: undefined,
      request: {
        method: "POST",
        url: "https://api.akonta.test/v1/chat?email=ama@example.com",
        data: '{"messages":[{"role":"user","content":"How much did Kofi pay?"}]}',
        cookies: { session: "abc" },
        query_string: "email=ama@example.com",
        headers: {
          "content-type": "application/json",
          "user-agent": "node",
          "X-Request-Id": "req-12345678",
          authorization: "Bearer token",
          "x-paystack-signature": "f00",
          cookie: "session=abc",
        },
      },
      user: { id: "user_1", ip_address: "203.0.113.7", email: "ama@example.com" },
    } as ErrorEvent);

    expect(event.request).toEqual({
      method: "POST",
      url: "https://api.akonta.test/v1/chat",
      headers: { "content-type": "application/json", "user-agent": "node", "X-Request-Id": "req-12345678" },
    });
    expect(event.user).toEqual({ id: "user_1" });
    expect(JSON.stringify(event)).not.toMatch(/ama@example\.com|Kofi|Bearer|f00|203\.0\.113\.7|session/);
  });

  it("drops a user with nothing but personal data, and leaves events without a request alone", () => {
    const event = scrubEvent({ type: undefined, message: "boom", user: { ip_address: "203.0.113.7" } } as ErrorEvent);
    expect(event.user).toBeUndefined();
    expect(event.message).toBe("boom");
    expect(event.request).toBeUndefined();
  });
});

describe("noopReporter", () => {
  it("accepts errors and flushes at once", async () => {
    expect(() => noopReporter.capture(new Error("ignored"), { businessId: "biz_1" })).not.toThrow();
    await expect(noopReporter.flush()).resolves.toBe(true);
  });
});

describe("createSentryReporter", () => {
  it("sends captured errors with their tags and environment through the transport", async () => {
    const sent: unknown[] = [];
    const reporter = createSentryReporter({
      dsn: "https://public@o0.ingest.sentry.io/0",
      environment: "test",
      release: "abc123",
      transport: () => ({
        send: async (envelope) => {
          sent.push(envelope);
          return {};
        },
        flush: async () => true,
      }),
    });

    reporter.capture(new Error("ledger exploded"), {
      requestId: "req-12345678",
      businessId: "biz_1",
      tags: { job: "reconciliation" },
    });
    await reporter.flush(1_000);

    const events = sent
      .flatMap((envelope) => (envelope as [unknown, [{ type: string }, unknown][]])[1])
      .filter(([header]) => header.type === "event")
      .map(([, event]) => event as ErrorEvent);
    expect(events).toHaveLength(1);
    const [event] = events;
    expect(event!.environment).toBe("test");
    expect(event!.release).toBe("abc123");
    expect(event!.tags).toMatchObject({ request_id: "req-12345678", business_id: "biz_1", job: "reconciliation" });
    expect(event!.exception?.values?.[0]).toMatchObject({ type: "Error", value: "ledger exploded" });
  });
});
