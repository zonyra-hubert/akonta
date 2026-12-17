import { randomBytes } from "node:crypto";
import { PaymentStatus } from "@akonta/db";
import { PaystackError } from "@akonta/paystack";
import { beforeEach, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import {
  PaystackConnectionError,
  createPaystackConnections,
  type PaystackConnections,
} from "../paystack/connection-service.js";
import { InMemoryConnectionStore } from "../paystack/connection-store.js";
import { FakePaystack, TEST_SECRET_KEY } from "../testing/paystack.js";
import { createInitializePayment, type InitializePayment } from "./initialize-payment.js";
import { InMemoryPaymentStore } from "./payment-store.js";
import { createStartCheckout } from "./start-checkout.js";

const CALLBACK = "http://localhost:3000/dashboard";

let paystack: FakePaystack;
let connections: PaystackConnections;
let payments: InMemoryPaymentStore;
let initializePayment: InitializePayment;
let counter: number;

beforeEach(async () => {
  paystack = new FakePaystack();
  paystack.validKeys.add(TEST_SECRET_KEY);
  connections = createPaystackConnections({
    store: new InMemoryConnectionStore(),
    encryptionKey: randomBytes(32),
    createClient: paystack.createClient,
  });
  await connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });
  payments = new InMemoryPaymentStore();
  counter = 0;
  initializePayment = createInitializePayment({
    startCheckout: createStartCheckout({
      connections,
      generateReference: () => `akt-test-${String(++counter).padStart(4, "0")}`,
    }),
    payments,
    callbackUrl: CALLBACK,
  });
});

describe("initializePayment", () => {
  it("starts a Paystack checkout and records a pending payment", async () => {
    const result = await initializePayment("biz_1", { amountPesewas: 2_500, email: "Ama@Example.com " });

    expect(result).toEqual({
      paymentId: "pay_1",
      reference: "akt-test-0001",
      status: "pending",
      amountPesewas: 2_500,
      currency: "GHS",
      checkoutUrl: "https://checkout.paystack.com/ac_akt-test-0001",
      accessCode: "ac_akt-test-0001",
    });
    expect(payments.rows).toEqual([
      expect.objectContaining({
        businessId: "biz_1",
        reference: "akt-test-0001",
        amountPesewas: 2_500,
        currency: "GHS",
        payerEmail: "ama@example.com",
        checkoutUrl: "https://checkout.paystack.com/ac_akt-test-0001",
        status: PaymentStatus.PENDING,
      }),
    ]);
  });

  it("sends Paystack the amount in pesewas, the callback and the business id", async () => {
    await initializePayment("biz_1", { amountPesewas: 2_500, email: "ama@example.com" });
    expect(paystack.initialized[0]).toEqual({
      secretKey: TEST_SECRET_KEY,
      input: {
        email: "ama@example.com",
        amountPesewas: 2_500,
        reference: "akt-test-0001",
        currency: "GHS",
        callbackUrl: CALLBACK,
        metadata: { akonta_business_id: "biz_1" },
      },
    });
  });

  it("uses a new reference for every payment", async () => {
    const first = await initializePayment("biz_1", { amountPesewas: 100, email: "a@b.co" });
    const second = await initializePayment("biz_1", { amountPesewas: 100, email: "a@b.co" });
    expect(first.reference).not.toBe(second.reference);
    expect(payments.rows).toHaveLength(2);
  });

  it.each([
    ["a fractional amount", { amountPesewas: 99.5, email: "a@b.co" }],
    ["an amount below GHS 0.10", { amountPesewas: 9, email: "a@b.co" }],
    ["a negative amount", { amountPesewas: -100, email: "a@b.co" }],
    ["an amount past the INTEGER column", { amountPesewas: 2_147_483_648, email: "a@b.co" }],
    ["a string amount", { amountPesewas: "100" as unknown as number, email: "a@b.co" }],
    ["a missing email", { amountPesewas: 100, email: "" }],
  ])("rejects %s before touching Paystack", async (_label, input) => {
    await expect(initializePayment("biz_1", input)).rejects.toBeInstanceOf(ZodError);
    expect(paystack.initialized).toHaveLength(0);
    expect(payments.rows).toHaveLength(0);
  });

  it("refuses businesses that have not connected Paystack", async () => {
    const error = await initializePayment("biz_2", { amountPesewas: 100, email: "a@b.co" }).catch((e) => e);
    expect(error).toBeInstanceOf(PaystackConnectionError);
    expect(error.code).toBe("NOT_CONNECTED");
  });

  it("stores nothing when Paystack fails", async () => {
    paystack.failWith = new PaystackError("UNAVAILABLE", "down", 503);
    await expect(initializePayment("biz_1", { amountPesewas: 100, email: "a@b.co" })).rejects.toBeInstanceOf(
      PaystackError,
    );
    expect(payments.rows).toHaveLength(0);
  });
});
