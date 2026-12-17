import { InvoiceStatus } from "@akonta/db";
import { beforeEach, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { InMemoryCustomerStore } from "../customers/customer-store.js";
import { createCreateInvoice, type CreateInvoice, type CreateInvoiceInput } from "./create-invoice.js";
import { InMemoryInvoiceStore } from "./invoice-store.js";

const NOW = new Date("2026-12-17T10:00:00.000Z");

let invoices: InMemoryInvoiceStore;
let createInvoice: CreateInvoice;
let customerId: string;
let rivalCustomerId: string;

beforeEach(async () => {
  const customers = new InMemoryCustomerStore();
  const person = { email: null, phone: null };
  ({ id: customerId } = await customers.create({ ...person, businessId: "biz_1", name: "Esi" }));
  ({ id: rivalCustomerId } = await customers.create({ ...person, businessId: "biz_2", name: "Yaw" }));
  invoices = new InMemoryInvoiceStore(customers);
  createInvoice = createCreateInvoice({ invoices, now: () => NOW });
});

describe("createInvoice", () => {
  it("issues an open, unpaid invoice with a number", async () => {
    const invoice = await createInvoice("biz_1", {
      customerId,
      amountPesewas: 45_000,
      description: " Catering for 20 ",
      dueDate: "2026-12-31",
    });

    expect(invoice).toEqual({
      id: "inv_1",
      businessId: "biz_1",
      customerId,
      number: "INV-0001",
      status: InvoiceStatus.OPEN,
      description: "Catering for 20",
      amountPesewas: 45_000,
      amountPaidPesewas: 0,
      currency: "GHS",
      dueDate: new Date("2026-12-31T00:00:00.000Z"),
      issuedAt: NOW,
    });
  });

  it("needs only a customer and an amount", async () => {
    const invoice = await createInvoice("biz_1", { customerId, amountPesewas: 100, description: "  " });
    expect(invoice).toMatchObject({ description: null, dueDate: null });
  });

  it("numbers each business's invoices separately", async () => {
    const numbers = [
      await createInvoice("biz_1", { customerId, amountPesewas: 100 }),
      await createInvoice("biz_2", { customerId: rivalCustomerId, amountPesewas: 100 }),
      await createInvoice("biz_1", { customerId, amountPesewas: 100 }),
    ].map((invoice) => invoice.number);
    expect(numbers).toEqual(["INV-0001", "INV-0001", "INV-0002"]);
  });

  it("refuses unknown customers and other businesses' customers alike", async () => {
    for (const id of ["cus_missing", rivalCustomerId]) {
      await expect(createInvoice("biz_1", { customerId: id, amountPesewas: 100 })).rejects.toMatchObject({
        name: "InvoiceError",
        code: "CUSTOMER_NOT_FOUND",
      });
    }
    expect(invoices.rows).toHaveLength(0);
  });

  it.each<[string, Record<string, unknown>]>([
    ["a missing customer", { customerId: undefined }],
    ["a fractional amount", { amountPesewas: 99.5 }],
    ["an amount below GHS 0.10", { amountPesewas: 9 }],
    ["an amount past the INTEGER column", { amountPesewas: 2_147_483_648 }],
    ["a string amount", { amountPesewas: "100" }],
    ["a description that is too long", { description: "x".repeat(201) }],
    ["a due date with a time", { dueDate: "2026-12-31T10:00:00Z" }],
    ["a day that does not exist", { dueDate: "2026-02-30" }],
  ])("rejects %s", async (_label, overrides) => {
    const input = { customerId, amountPesewas: 100, ...overrides } as CreateInvoiceInput;
    await expect(createInvoice("biz_1", input)).rejects.toBeInstanceOf(ZodError);
    expect(invoices.rows).toHaveLength(0);
  });
});
