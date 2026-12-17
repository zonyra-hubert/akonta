import { InvoiceStatus } from "@akonta/db";
import { PaystackError } from "@akonta/paystack";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { InMemoryCustomerStore } from "../customers/customer-store.js";
import type { StartCheckout } from "../payments/start-checkout.js";
import { InMemoryInvoiceStore, type StoredInvoice } from "./invoice-store.js";
import { createCreatePaymentLink, type CreatePaymentLink } from "./payment-link.js";

const CALLBACK = "http://localhost:3000/payment-complete";

let customers: InMemoryCustomerStore;
let invoices: InMemoryInvoiceStore;
let startCheckout: ReturnType<typeof vi.fn<StartCheckout>>;
let createPaymentLink: CreatePaymentLink;

beforeEach(() => {
  customers = new InMemoryCustomerStore();
  invoices = new InMemoryInvoiceStore(customers);
  let count = 0;
  startCheckout = vi.fn<StartCheckout>(async () => {
    const reference = `akt-test-${++count}`;
    return { reference, checkoutUrl: `https://checkout.paystack.com/${reference}`, accessCode: reference };
  });
  createPaymentLink = createCreatePaymentLink({ invoices, startCheckout, callbackUrl: CALLBACK });
});

async function issueInvoice(email: string | null = "esi@example.com"): Promise<StoredInvoice> {
  const customer = await customers.create({ businessId: "biz_1", name: "Esi", email, phone: null });
  const invoice = await invoices.create({
    businessId: "biz_1",
    customerId: customer.id,
    amountPesewas: 45_000,
    currency: "GHS",
    description: null,
    dueDate: null,
    issuedAt: new Date(),
  });
  return invoice!;
}

/** Changes a stored invoice behind the service's back, as the webhook worker would. */
function change(invoice: StoredInvoice, fields: Partial<StoredInvoice>): void {
  invoices.rows[invoices.rows.indexOf(invoice)] = { ...invoice, ...fields };
}

describe("createPaymentLink", () => {
  it("opens a checkout for the invoice, billed to the customer", async () => {
    const invoice = await issueInvoice();

    const link = await createPaymentLink("biz_1", invoice.id);

    expect(link).toEqual({
      paymentId: "pay_1",
      reference: "akt-test-1",
      amountPesewas: 45_000,
      payerEmail: "esi@example.com",
      checkoutUrl: "https://checkout.paystack.com/akt-test-1",
    });
    expect(startCheckout).toHaveBeenCalledWith({
      businessId: "biz_1",
      amountPesewas: 45_000,
      email: "esi@example.com",
      callbackUrl: CALLBACK,
      metadata: { akonta_invoice_number: "INV-0001" },
    });
  });

  it("returns the same link when asked again, without calling Paystack", async () => {
    const invoice = await issueInvoice();
    const first = await createPaymentLink("biz_1", invoice.id);
    const second = await createPaymentLink("biz_1", invoice.id, { email: "someone.else@example.com" });

    expect(second).toEqual(first);
    expect(startCheckout).toHaveBeenCalledOnce();
  });

  it("gives two simultaneous requests one link", async () => {
    const invoice = await issueInvoice();
    const links = await Promise.all([
      createPaymentLink("biz_1", invoice.id),
      createPaymentLink("biz_1", invoice.id),
    ]);
    expect(links[0]).toEqual(links[1]);
    expect(invoices.links.size).toBe(1);
  });

  it("bills the email given instead of the one on file", async () => {
    const invoice = await issueInvoice();
    const link = await createPaymentLink("biz_1", invoice.id, { email: " Accounts@Example.com " });
    expect(link.payerEmail).toBe("accounts@example.com");
  });

  it("asks for an email when the customer has none", async () => {
    const invoice = await issueInvoice(null);
    await expect(createPaymentLink("biz_1", invoice.id)).rejects.toMatchObject({ code: "PAYER_EMAIL_REQUIRED" });
    expect(startCheckout).not.toHaveBeenCalled();

    await expect(createPaymentLink("biz_1", invoice.id, { email: "esi@example.com" })).resolves.toMatchObject({
      payerEmail: "esi@example.com",
    });
  });

  it("charges only what is still owed", async () => {
    const invoice = await issueInvoice();
    change(invoice, { amountPaidPesewas: 15_000 });
    await expect(createPaymentLink("biz_1", invoice.id)).resolves.toMatchObject({ amountPesewas: 30_000 });
  });

  it.each([InvoiceStatus.PAID, InvoiceStatus.VOID, InvoiceStatus.DRAFT])("refuses a %s invoice", async (status) => {
    const invoice = await issueInvoice();
    change(invoice, { status });
    await expect(createPaymentLink("biz_1", invoice.id)).rejects.toMatchObject({ code: "INVOICE_NOT_PAYABLE" });
    expect(startCheckout).not.toHaveBeenCalled();
  });

  it("withholds the link when the invoice is settled while Paystack is answering", async () => {
    const invoice = await issueInvoice();
    startCheckout.mockImplementationOnce(async () => {
      change(invoice, { status: InvoiceStatus.PAID });
      return { reference: "akt-late", checkoutUrl: "https://checkout.paystack.com/late", accessCode: "late" };
    });
    await expect(createPaymentLink("biz_1", invoice.id)).rejects.toMatchObject({ code: "INVOICE_NOT_PAYABLE" });
    expect(invoices.links.size).toBe(0);
  });

  it("hides other businesses' invoices", async () => {
    const invoice = await issueInvoice();
    await expect(createPaymentLink("biz_2", invoice.id)).rejects.toMatchObject({ code: "INVOICE_NOT_FOUND" });
    await expect(createPaymentLink("biz_1", "inv_missing")).rejects.toMatchObject({ code: "INVOICE_NOT_FOUND" });
  });

  it("rejects a malformed email", async () => {
    const invoice = await issueInvoice();
    await expect(createPaymentLink("biz_1", invoice.id, { email: "nope" })).rejects.toBeInstanceOf(ZodError);
  });

  it("stores nothing when Paystack fails, so the owner can try again", async () => {
    const invoice = await issueInvoice();
    startCheckout.mockRejectedValueOnce(new PaystackError("UNAVAILABLE", "down", 503));
    await expect(createPaymentLink("biz_1", invoice.id)).rejects.toBeInstanceOf(PaystackError);
    expect(invoices.links.size).toBe(0);
    await expect(createPaymentLink("biz_1", invoice.id)).resolves.toMatchObject({ amountPesewas: 45_000 });
  });
});
