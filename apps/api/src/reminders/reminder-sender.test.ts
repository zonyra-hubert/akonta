import { describe, expect, it, vi } from "vitest";
import { createLogReminderSender, maskEmail, renderReminder, type PaymentReminder } from "./reminder-sender.js";

const reminder: PaymentReminder = {
  to: "kofi@example.com",
  customerName: "Kofi Boateng",
  businessName: "Ama's Kitchen",
  invoiceNumber: "INV-0002",
  amountDuePesewas: 20_000,
  dueDate: "2026-12-25",
  paymentUrl: "https://checkout.paystack.com/abc123",
};

describe("renderReminder", () => {
  it("writes a short, polite email with the amount, due date and link", () => {
    const { subject, text } = renderReminder(reminder);
    expect(subject).toBe("Reminder: INV-0002 from Ama's Kitchen, GHS 200.00 due");
    expect(text).toContain("Dear Kofi Boateng,");
    expect(text).toContain("GHS 200.00 is still outstanding on invoice INV-0002, due on 25 December 2026.");
    expect(text.split("\n")).toContain("https://checkout.paystack.com/abc123");
    expect(text.trimEnd().endsWith("Ama's Kitchen")).toBe(true);
  });

  it("leaves out the due date when there is none", () => {
    expect(renderReminder({ ...reminder, dueDate: null }).text).toContain("outstanding on invoice INV-0002.");
  });

  it("asks the customer to get in touch when there is no link", () => {
    const { text } = renderReminder({ ...reminder, paymentUrl: null });
    expect(text).toContain("Please get in touch with Ama's Kitchen to arrange payment.");
    expect(text).not.toContain("https://");
  });
});

describe("maskEmail", () => {
  it.each([
    ["kofi@example.com", "k***@example.com"],
    ["a@b.co", "a***@b.co"],
    ["not-an-email", "***"],
    ["@example.com", "***"],
  ])("%s -> %s", (email, masked) => {
    expect(maskEmail(email)).toBe(masked);
  });
});

describe("createLogReminderSender", () => {
  it("logs the subject and a masked address, never the full address", async () => {
    const log = vi.fn();
    await createLogReminderSender(log).send(reminder);
    expect(log).toHaveBeenCalledOnce();
    const [line] = log.mock.calls[0] as [string];
    expect(line).toContain("k***@example.com");
    expect(line).toContain("Reminder: INV-0002");
    expect(line).not.toContain("kofi@example.com");
  });
});
