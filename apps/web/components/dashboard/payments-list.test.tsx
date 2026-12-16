import { PaymentStatus } from "@akonta/db";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { RecentPayment } from "@/lib/payments/recent-payments";
import { PaymentsList } from "./payments-list";

const NOW = new Date("2026-12-16T14:00:00.000Z");

function payment(overrides: Partial<RecentPayment> = {}): RecentPayment {
  return {
    id: "pay_1",
    reference: "akt-1",
    status: PaymentStatus.SUCCESS,
    amountPesewas: 2_500,
    payer: "Kofi Boateng",
    channel: "Mobile money",
    at: new Date("2026-12-16T09:04:00.000Z"),
    ...overrides,
  };
}

function render(...payments: RecentPayment[]): string {
  return renderToStaticMarkup(<PaymentsList payments={payments} now={NOW} />);
}

describe("PaymentsList", () => {
  it("shows who paid, how, when, how much and the reference", () => {
    const html = render(payment());
    for (const part of ["Kofi Boateng", "Mobile money", "Today, 09:04", "GHS 25.00", "akt-1", "Paid"]) {
      expect(html).toContain(part);
    }
    expect(html).toContain('dateTime="2026-12-16T09:04:00.000Z"');
  });

  it("leaves the channel out until the payer has picked one", () => {
    expect(render(payment({ channel: null }))).not.toContain("·");
  });

  it("says so when nobody is known to have paid", () => {
    expect(render(payment({ payer: null }))).toContain("Unknown payer");
  });

  it("escapes names, which come from outside", () => {
    const html = render(payment({ payer: "<script>alert(1)</script>" }));
    expect(html).not.toContain("<script>");
  });

  it("names every status in plain words", () => {
    for (const status of Object.values(PaymentStatus)) {
      const html = render(payment({ status }));
      expect(html).not.toContain(status);
      expect(html).toMatch(/Paid|Pending|Failed|Abandoned|Reversed/);
    }
  });

  it("keeps the order it is given", () => {
    const html = render(payment({ id: "a", reference: "newer" }), payment({ id: "b", reference: "older" }));
    expect(html.indexOf("newer")).toBeLessThan(html.indexOf("older"));
  });

  it("explains an empty list", () => {
    expect(render()).toContain("No payments yet");
  });
});
