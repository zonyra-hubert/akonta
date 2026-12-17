import { randomBytes } from "node:crypto";
import { REFERENCE_PATTERN } from "@akonta/paystack";
import { beforeEach, describe, expect, it } from "vitest";
import { createPaystackConnections, type PaystackConnections } from "../paystack/connection-service.js";
import { InMemoryConnectionStore } from "../paystack/connection-store.js";
import { FakePaystack, TEST_SECRET_KEY } from "../testing/paystack.js";
import { createStartCheckout } from "./start-checkout.js";

let paystack: FakePaystack;
let connections: PaystackConnections;

const request = {
  businessId: "biz_1",
  amountPesewas: 2_500,
  email: "ama@example.com",
  callbackUrl: "http://localhost:3000/dashboard",
};

beforeEach(async () => {
  paystack = new FakePaystack();
  paystack.validKeys.add(TEST_SECRET_KEY);
  connections = createPaystackConnections({
    store: new InMemoryConnectionStore(),
    encryptionKey: randomBytes(32),
    createClient: paystack.createClient,
  });
  await connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });
});

describe("startCheckout", () => {
  it("returns the checkout under a new Akonta reference", async () => {
    const startCheckout = createStartCheckout({ connections });
    const first = await startCheckout(request);
    const second = await startCheckout(request);

    expect(first.reference).toMatch(REFERENCE_PATTERN);
    expect(first.checkoutUrl).toBe(`https://checkout.paystack.com/ac_${first.reference}`);
    expect(second.reference).not.toBe(first.reference);
  });

  it("passes metadata on, but never lets it rename the business", async () => {
    const startCheckout = createStartCheckout({ connections });
    await startCheckout({
      ...request,
      metadata: { akonta_invoice_number: "INV-0001", akonta_business_id: "biz_2" },
    });
    expect(paystack.initialized[0]?.input.metadata).toEqual({
      akonta_invoice_number: "INV-0001",
      akonta_business_id: "biz_1",
    });
  });

  it("refuses a business that has not connected Paystack", async () => {
    const startCheckout = createStartCheckout({ connections });
    await expect(startCheckout({ ...request, businessId: "biz_2" })).rejects.toMatchObject({ code: "NOT_CONNECTED" });
    expect(paystack.initialized).toHaveLength(0);
  });
});
