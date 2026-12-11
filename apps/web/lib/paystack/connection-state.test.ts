import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import { loadPaystackCardState } from "./connection-state";

const connection = {
  mode: "test" as const,
  secretKeyLast4: "4567",
  publicKey: null,
  connectedAt: new Date(),
  webhookUrl: "http://localhost:4000/webhooks/paystack/biz_1",
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("loadPaystackCardState", () => {
  it("reports a connection", async () => {
    await expect(loadPaystackCardState({ getPaystackConnection: async () => connection })).resolves.toEqual({
      status: "connected",
      connection,
    });
  });

  it("reports no connection", async () => {
    await expect(loadPaystackCardState({ getPaystackConnection: async () => null })).resolves.toEqual({
      status: "disconnected",
    });
  });

  it("degrades to unknown when the API fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const api = {
      getPaystackConnection: async () => {
        throw new ApiError(0, "NETWORK_ERROR", "unreachable");
      },
    };
    await expect(loadPaystackCardState(api)).resolves.toEqual({ status: "unknown" });
  });

  it("does not swallow programming errors", async () => {
    const api = {
      getPaystackConnection: async () => {
        throw new TypeError("boom");
      },
    };
    await expect(loadPaystackCardState(api)).rejects.toThrow("boom");
  });
});
