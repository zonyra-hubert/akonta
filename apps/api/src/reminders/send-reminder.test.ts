import { PaystackError } from "@akonta/paystack";
import { describe, expect, it, vi } from "vitest";
import { InMemoryCustomerStore } from "../customers/customer-store.js";
import { InvoiceError } from "../invoices/errors.js";
import { InMemoryInvoiceStore } from "../invoices/invoice-store.js";
import type { CreatePaymentLink } from "../invoices/payment-link.js";
import { PaystackConnectionError } from "../paystack/connection-service.js";
import type { PaymentReminder } from "./reminder-sender.js";
import { createSendReminder } from "./send-reminder.js";

const LINK = {
  paymentId: "pay_1",
  reference: "AKN-1",
  amountPesewas: 20_000,
  payerEmail: "kofi@example.com",
  checkoutUrl: "https://checkout.paystack.com/abc",
};

async function setup({ email = "kofi@example.com" as string | null, link = (async () => LINK) as CreatePaymentLink } = {}) {
  const customers = new InMemoryCustomerStore();
  const customer = await customers.create({ businessId: "biz_1", name: "Kofi Boateng", email, phone: null });
  const invoices = new InMemoryInvoiceStore(customers);
  const invoice = (await invoices.create({
    businessId: "biz_1",
    customerId: customer.id,
    amountPesewas: 30_000,
    currency: "GHS",
    description: null,
    dueDate: new Date("2026-12-25T00:00:00.000Z"),
    issuedAt: new Date("2026-12-20T09:00:00.000Z"),
  }))!;
  const sent: PaymentReminder[] = [];
  const onLinkUnavailable = vi.fn();
  const send = createSendReminder({
    invoices,
    createPaymentLink: link,
    sender: { send: async (reminder) => void sent.push(reminder) },
    businessName: async () => "Ama's Kitchen",
    onLinkUnavailable,
  });
  return { invoices, invoice, sent, send, onLinkUnavailable };
}

describe("sendReminder", () => {
  it("emails the customer what is still owed, with the payment link", async () => {
    const { invoice, sent, send, invoices } = await setup();
    invoices.rows[0] = { ...invoice, amountPaidPesewas: 10_000 };

    expect(await send("biz_1", invoice.id)).toEqual({
      invoiceId: invoice.id,
      invoiceNumber: "INV-0001",
      sentTo: "kofi@example.com",
      amountDuePesewas: 20_000,
      paymentUrl: LINK.checkoutUrl,
    });
    expect(sent).toEqual([
      {
        to: "kofi@example.com",
        customerName: "Kofi Boateng",
        businessName: "Ama's Kitchen",
        invoiceNumber: "INV-0001",
        amountDuePesewas: 20_000,
        dueDate: "2026-12-25",
        paymentUrl: LINK.checkoutUrl,
      },
    ]);
  });

  it.each([
    ["Paystack is not connected", new PaystackConnectionError("NOT_CONNECTED", "Connect Paystack first.")],
    ["Paystack does not answer", new PaystackError("UNAVAILABLE", "Paystack is unreachable.")],
  ])("still sends, without a link, when %s", async (_case, failure) => {
    const { invoice, sent, send, onLinkUnavailable } = await setup({ link: async () => Promise.reject(failure) });
    expect((await send("biz_1", invoice.id)).paymentUrl).toBeNull();
    expect(sent[0]?.paymentUrl).toBeNull();
    expect(onLinkUnavailable).toHaveBeenCalledWith(failure);
  });

  it("does not swallow unexpected failures while getting the link", async () => {
    const boom = new Error("database down");
    const { invoice, sent, send } = await setup({ link: async () => Promise.reject(boom) });
    await expect(send("biz_1", invoice.id)).rejects.toBe(boom);
    expect(sent).toEqual([]);
  });

  it("sends nothing for an invoice paid since the reminder was proposed", async () => {
    const { invoice, sent, send, invoices } = await setup();
    invoices.rows[0] = { ...invoice, amountPaidPesewas: 30_000 };
    await expect(send("biz_1", invoice.id)).rejects.toMatchObject({ code: "INVOICE_NOT_PAYABLE" });
    expect(sent).toEqual([]);
  });

  it("sends nothing for an invoice that is no longer open", async () => {
    const { invoice, sent, send, invoices } = await setup();
    invoices.rows[0] = { ...invoice, status: "VOID" };
    await expect(send("biz_1", invoice.id)).rejects.toMatchObject({ code: "INVOICE_NOT_PAYABLE" });
    expect(sent).toEqual([]);
  });

  it("refuses a customer with no email address", async () => {
    const { invoice, send } = await setup({ email: null });
    await expect(send("biz_1", invoice.id)).rejects.toThrow(
      new InvoiceError("PAYER_EMAIL_REQUIRED", "Kofi Boateng has no email address to send a reminder to."),
    );
  });

  it("never reminds about another business's invoice", async () => {
    const { invoice, sent, send } = await setup();
    await expect(send("biz_2", invoice.id)).rejects.toMatchObject({ code: "INVOICE_NOT_FOUND" });
    expect(sent).toEqual([]);
  });
});
