import type { Metadata } from "next";

export const metadata: Metadata = { title: "Thank you · Akonta", robots: { index: false } };

/**
 * Where Paystack sends a customer after an invoice checkout. Public, and deliberately vague:
 * anyone can open this URL, so it never claims a payment went through. Only the signed webhook
 * decides that.
 */
export default function PaymentCompletePage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-lg flex-col justify-center gap-3 px-6 py-12">
      <h1 className="text-2xl font-semibold">Thank you</h1>
      <p className="text-stone-600">
        Paystack emails you a receipt as soon as your payment goes through, and tells the business at the same
        time. You can close this page.
      </p>
    </main>
  );
}
