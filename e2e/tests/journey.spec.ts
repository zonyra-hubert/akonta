import { expect, test, type Page } from "@playwright/test";

/**
 * One owner's first day with Akonta, through the browser against the real stack: sign up and
 * open the books. Each step builds on the last, so they run in order on one page, and a retry
 * starts again from a new account.
 */

const owner = {
  name: "Ama Mensah",
  // Unique per run (and per retry), since the database keeps every account until the next reset.
  email: `ama+${Date.now()}@example.com`,
  password: "correct horse battery staple",
  business: "Ama's Kitchen",
};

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
});
