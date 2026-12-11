import { randomBytes } from "node:crypto";
import { PaystackError, computeWebhookSignature } from "@akonta/paystack";
import { beforeEach, describe, expect, it } from "vitest";
import { SecretBoxError, openSecret } from "../crypto/secret-box.js";
import {
  FakePaystack,
  LIVE_SECRET_KEY,
  TEST_PUBLIC_KEY,
  TEST_SECRET_KEY,
} from "../testing/paystack.js";
import {
  PaystackConnectionError,
  createPaystackConnections,
  type PaystackConnections,
} from "./connection-service.js";
import { InMemoryConnectionStore } from "./connection-store.js";

const encryptionKey = randomBytes(32);

let store: InMemoryConnectionStore;
let paystack: FakePaystack;
let connections: PaystackConnections;

beforeEach(() => {
  store = new InMemoryConnectionStore();
  paystack = new FakePaystack();
  paystack.validKeys.add(TEST_SECRET_KEY);
  connections = createPaystackConnections({ store, encryptionKey, createClient: paystack.createClient });
});

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof PaystackConnectionError || error instanceof PaystackError) return error.code;
    throw error;
  }
  throw new Error("expected a rejection");
}

describe("connect", () => {
  it("stores a verified test key sealed, and reveals only its last four", async () => {
    const view = await connections.connect("biz_1", { secretKey: TEST_SECRET_KEY, publicKey: TEST_PUBLIC_KEY });

    expect(view).toEqual({
      mode: "test",
      secretKeyLast4: "4567",
      publicKey: TEST_PUBLIC_KEY,
      connectedAt: expect.any(Date),
    });
    const row = store.rows.get("biz_1")!;
    expect(row.secretKeyCiphertext).not.toContain(TEST_SECRET_KEY);
    expect(openSecret(row.secretKeyCiphertext, encryptionKey, "biz_1")).toBe(TEST_SECRET_KEY);
  });

  it("trims pasted whitespace and treats a blank public key as absent", async () => {
    const view = await connections.connect("biz_1", { secretKey: `  ${TEST_SECRET_KEY}\n`, publicKey: "  " });
    expect(view.publicKey).toBeNull();
    expect(openSecret(store.rows.get("biz_1")!.secretKeyCiphertext, encryptionKey, "biz_1")).toBe(TEST_SECRET_KEY);
  });

  it("replaces an earlier connection", async () => {
    const otherKey = "sk_test_ffffffffffffffffffffffffffffffffffff9999";
    paystack.validKeys.add(otherKey);
    await connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });
    const view = await connections.connect("biz_1", { secretKey: otherKey });
    expect(view.secretKeyLast4).toBe("9999");
    expect(store.rows.size).toBe(1);
  });

  it.each([
    ["an empty key", { secretKey: "" }, "INVALID_KEY"],
    ["a public key in the secret field", { secretKey: TEST_PUBLIC_KEY }, "INVALID_KEY"],
    ["something else entirely", { secretKey: "hello" }, "INVALID_KEY"],
    ["a live secret key", { secretKey: LIVE_SECRET_KEY }, "LIVE_MODE_NOT_ALLOWED"],
    ["a secret key as the public key", { secretKey: TEST_SECRET_KEY, publicKey: TEST_SECRET_KEY }, "INVALID_KEY"],
    [
      "a live public key",
      { secretKey: TEST_SECRET_KEY, publicKey: ["pk", "live", "0123456789abcdef0123456789abcdef89abcdef"].join("_") },
      "LIVE_MODE_NOT_ALLOWED",
    ],
  ])("refuses %s without calling Paystack or storing anything", async (_label, input, code) => {
    paystack.failWith = new PaystackError("UNAVAILABLE", "should not be called");
    expect(await codeOf(connections.connect("biz_1", input))).toBe(code);
    expect(store.rows.size).toBe(0);
  });

  it("refuses a well-formed key that Paystack rejects", async () => {
    const unknown = "sk_test_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    expect(await codeOf(connections.connect("biz_1", { secretKey: unknown }))).toBe("KEY_REJECTED");
    expect(store.rows.size).toBe(0);
  });

  it("lets an outage surface as a retryable Paystack error and stores nothing", async () => {
    paystack.failWith = new PaystackError("UNAVAILABLE", "down", 503);
    expect(await codeOf(connections.connect("biz_1", { secretKey: TEST_SECRET_KEY }))).toBe("UNAVAILABLE");
    expect(store.rows.size).toBe(0);
  });
});

describe("status and disconnect", () => {
  it("reports nothing before connecting", async () => {
    await expect(connections.status("biz_1")).resolves.toBeNull();
  });

  it("reports the connection, then forgets it on disconnect", async () => {
    await connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });
    await expect(connections.status("biz_1")).resolves.toMatchObject({ mode: "test", secretKeyLast4: "4567" });
    await expect(connections.disconnect("biz_1")).resolves.toBe(true);
    await expect(connections.status("biz_1")).resolves.toBeNull();
    await expect(connections.disconnect("biz_1")).resolves.toBe(false);
  });

  it("keeps businesses apart", async () => {
    await connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });
    await expect(connections.status("biz_2")).resolves.toBeNull();
  });
});

describe("clientFor", () => {
  it("returns a client that uses the business's own key", async () => {
    await connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });
    const client = await connections.clientFor("biz_1");
    await client.initializeTransaction({ email: "a@b.co", amountPesewas: 100, reference: "akt-ref-0001" });
    expect(paystack.initialized[0]?.secretKey).toBe(TEST_SECRET_KEY);
  });

  it("fails with NOT_CONNECTED when there are no keys", async () => {
    expect(await codeOf(connections.clientFor("biz_1"))).toBe("NOT_CONNECTED");
  });

  it("will not open a sealed key copied onto another business's row", async () => {
    await connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });
    store.rows.set("biz_2", { ...store.rows.get("biz_1")!, businessId: "biz_2" });
    await expect(connections.clientFor("biz_2")).rejects.toBeInstanceOf(SecretBoxError);
  });
});

describe("verifyWebhook", () => {
  const body = Buffer.from('{"event":"charge.success","data":{"id":1,"reference":"akt-abc123"}}');

  it("accepts a body signed with the business's secret key", async () => {
    await connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });
    const signature = computeWebhookSignature(body, TEST_SECRET_KEY);
    await expect(connections.verifyWebhook("biz_1", body, signature)).resolves.toBe(true);
  });

  it("rejects a signature made with a different key", async () => {
    await connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });
    const signature = computeWebhookSignature(body, "sk_test_someone-elses-key-0000000000000000");
    await expect(connections.verifyWebhook("biz_1", body, signature)).resolves.toBe(false);
  });

  it("rejects a missing signature", async () => {
    await connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });
    await expect(connections.verifyWebhook("biz_1", body, undefined)).resolves.toBe(false);
  });

  it("checks against the business named, not any connected business", async () => {
    await connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });
    const signature = computeWebhookSignature(body, TEST_SECRET_KEY);
    expect(await codeOf(connections.verifyWebhook("biz_2", body, signature))).toBe("NOT_CONNECTED");
  });

  it("refuses to unseal a key row copied from another business", async () => {
    await connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });
    store.rows.set("biz_2", { ...store.rows.get("biz_1")!, businessId: "biz_2" });
    const signature = computeWebhookSignature(body, TEST_SECRET_KEY);
    await expect(connections.verifyWebhook("biz_2", body, signature)).rejects.toBeInstanceOf(SecretBoxError);
  });
});
