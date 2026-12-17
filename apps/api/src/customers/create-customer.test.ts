import { beforeEach, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { createCreateCustomer, type CreateCustomer, type CreateCustomerInput } from "./create-customer.js";
import { CustomerEmailTakenError, InMemoryCustomerStore } from "./customer-store.js";

let customers: InMemoryCustomerStore;
let createCustomer: CreateCustomer;

beforeEach(() => {
  customers = new InMemoryCustomerStore();
  createCustomer = createCreateCustomer({ customers });
});

describe("createCustomer", () => {
  it("stores a tidied name, a lower-cased email and the phone as typed", async () => {
    const customer = await createCustomer("biz_1", {
      name: "  Esi   Owusu ",
      email: " Esi@Example.COM ",
      phone: " 024 123 4567 ",
    });

    expect(customer).toMatchObject({
      id: "cus_1",
      businessId: "biz_1",
      name: "Esi Owusu",
      email: "esi@example.com",
      phone: "024 123 4567",
    });
    expect(customers.rows).toEqual([customer]);
  });

  it("needs only a name", async () => {
    expect(await createCustomer("biz_1", { name: "Kofi" })).toMatchObject({ email: null, phone: null });
    expect(await createCustomer("biz_1", { name: "Yaw", email: null, phone: null })).toMatchObject({ email: null });
  });

  it.each<[string, unknown]>([
    ["a blank name", { name: "   " }],
    ["a missing name", {}],
    ["a name that is too long", { name: "x".repeat(121) }],
    ["control characters in the name", { name: "Esi\u0000Owusu" }],
    ["a malformed email", { name: "Esi", email: "esi@" }],
    ["a blank email", { name: "Esi", email: "" }],
    ["words in the phone number", { name: "Esi", phone: "call me maybe" }],
    ["a phone number that is cut short", { name: "Esi", phone: "024 123" }],
  ])("rejects %s", async (_label, input) => {
    await expect(createCustomer("biz_1", input as CreateCustomerInput)).rejects.toBeInstanceOf(ZodError);
    expect(customers.rows).toHaveLength(0);
  });

  it.each(["0241234567", "+233 24 123 4567", "+233 (0)24-123-4567"])("accepts the phone number %s", async (phone) => {
    expect(await createCustomer("biz_1", { name: "Esi", phone })).toMatchObject({ phone });
  });

  it("refuses an email the business already has, whatever its capitals", async () => {
    await createCustomer("biz_1", { name: "Esi", email: "esi@example.com" });
    await expect(createCustomer("biz_1", { name: "Esi O.", email: "ESI@example.com" })).rejects.toBeInstanceOf(
      CustomerEmailTakenError,
    );
  });

  it("lets two businesses share a customer, and one business have many without emails", async () => {
    await createCustomer("biz_1", { name: "Esi", email: "esi@example.com" });
    await createCustomer("biz_2", { name: "Esi", email: "esi@example.com" });
    await createCustomer("biz_1", { name: "Kofi" });
    await createCustomer("biz_1", { name: "Yaw" });
    expect(customers.rows).toHaveLength(4);
  });
});
