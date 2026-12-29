import { expect, test, type Page } from "@playwright/test";
import { CONTROL_PREFIX } from "../src/fakes/paystack.js";
import { PAYSTACK_TEST_SECRET_KEY, PAYSTACK_URL } from "../src/stack.js";

/**
 * One owner's first day with Akonta, through the browser against the real stack: sign up, open
 * the books, connect Paystack and take a payment that the worker books into the ledger. Each step builds on the last, so they run in order on one page, and a retry
 * starts again from a new account.
 */

const owner = {
  name: "Ama Mensah",
  // Unique per run (and per retry), since the database keeps every account until the next reset.
  email: `ama+${Date.now()}@example.com`,
  password: "correct horse battery staple",
  business: "Ama's Kitchen",
};

/** What the test customer pays: GHS 150.00. */
const SALE = { cedis: "150", formatted: "GHS 150.00" };

test.describe.serial("an owner's first day", () => {
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
  });

  test.afterAll(async () => {
    await page.close();
  });

  test("signs up and opens the books", async () => {
    await page.goto("/");
    await page.getByRole("link", { name: "Create an account" }).click();

    await page.getByLabel("Your name").fill(owner.name);
    await page.getByLabel("Email").fill(owner.email);
    await page.getByLabel("Password").fill(owner.password);
    await page.getByRole("button", { name: "Create account" }).click();

    // A new account has no business yet, so it lands on onboarding.
    await expect(page).toHaveURL(/\/onboarding$/);
    await expect(page.getByRole("heading", { name: /Akwaaba, Ama/ })).toBeVisible();
    await page.getByLabel("Business name").fill(owner.business);
    await page.getByRole("button", { name: "Set up my books" }).click();

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("heading", { level: 1, name: owner.business })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Your books are open" })).toBeVisible();
    // Empty books: nothing earned yet.
    const revenue = page.getByRole("region", { name: "Revenue" });
    await expect(revenue.getByText("GHS 0.00").first()).toBeVisible();
  });

  test("signs out and back in to the same books", async () => {
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/$/);

    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/sign-in\?callbackUrl=%2Fdashboard$/);
    await page.getByLabel("Email").fill(owner.email);
    await page.getByLabel("Password").fill(owner.password);
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("heading", { level: 1, name: owner.business })).toBeVisible();
  });

  test("connects Paystack in test mode", async () => {
    const paystack = page.getByRole("region", { name: "Paystack" });

    // A key Paystack does not know is refused with the reason, and nothing is stored.
    await paystack.getByLabel("Test secret key").fill("sk_test_00000000000000000000000000000000000000ff");
    await paystack.getByRole("button", { name: "Connect Paystack" }).click();
    await expect(paystack.getByText("Paystack did not accept that secret key")).toBeVisible();

    await paystack.getByLabel("Test secret key").fill(PAYSTACK_TEST_SECRET_KEY);
    await paystack.getByRole("button", { name: "Connect Paystack" }).click();
    await expect(paystack.getByText(`sk_test_…${PAYSTACK_TEST_SECRET_KEY.slice(-4)}`)).toBeVisible();

    // The owner pastes the webhook URL into Paystack's dashboard; here, into the stand-in.
    const webhookUrl = await paystack.getByLabel("Webhook URL").inputValue();
    expect(webhookUrl).toMatch(/\/webhooks\/paystack\/[\w-]+$/);
    const response = await page.request.put(`${PAYSTACK_URL}${CONTROL_PREFIX}/webhook-url`, {
      data: { secretKey: PAYSTACK_TEST_SECRET_KEY, url: webhookUrl },
    });
    expect(response.ok()).toBe(true);
  });

  test("takes a test payment that the worker books into the ledger", async () => {
    const paystack = page.getByRole("region", { name: "Paystack" });
    await paystack.getByLabel("Amount (GHS)").fill(SALE.cedis);
    await expect(paystack.getByLabel("Payer's email")).toHaveValue(owner.email);
    await paystack.getByRole("button", { name: "Pay with Paystack (test)" }).click();

    // Paystack's hosted checkout, for the amount Akonta asked for.
    await expect(page.getByRole("heading", { name: "Paystack Checkout" })).toBeVisible();
    await expect(page.getByTestId("checkout-amount")).toHaveText(SALE.formatted);
    await page.getByRole("button", { name: `Pay ${SALE.formatted}` }).click();

    // Back on the dashboard with the reference; the webhook has already been delivered.
    await expect(page).toHaveURL(/\/dashboard\?trxref=[^&]+&reference=/);
    const reference = new URL(page.url()).searchParams.get("reference")!;
    await expect(page.getByRole("status").filter({ hasText: "Back from Paystack" })).toContainText(reference);

    // The worker books it in the background: reload until the ledger shows the sale.
    await expect(async () => {
      await page.reload();
      const payment = page.getByRole("region", { name: "Recent payments" }).getByRole("listitem").filter({ hasText: reference });
      await expect(payment.getByText("Paid", { exact: true })).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 20_000 });

    const revenue = page.getByRole("region", { name: "Revenue" });
    // Today, this week and this month all hold the one sale, at its full amount (fees are an expense).
    await expect(revenue.getByText(SALE.formatted)).toHaveCount(3);
  });
});
