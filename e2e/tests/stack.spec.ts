import { expect, test } from "@playwright/test";
import { API_URL, PAYSTACK_TEST_SECRET_KEY, PAYSTACK_URL } from "../src/stack.js";

// Before the journey: every part of the stack answers, so a failure further on is about the
// product, not the setup.

test("the API is up and can reach its database", async ({ request }) => {
  const response = await request.get(`${API_URL}/health`);
  expect(response.ok()).toBe(true);
  expect(await response.json()).toEqual({ status: "ok", service: "akonta-api", database: "up" });
});

test("the Paystack stand-in knows the journey's test key", async ({ request }) => {
  const response = await request.get(`${PAYSTACK_URL}/balance`, {
    headers: { authorization: `Bearer ${PAYSTACK_TEST_SECRET_KEY}` },
  });
  expect(response.status()).toBe(200);
});

test("the web app serves its landing page", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Know where every cedi went." })).toBeVisible();
  await expect(page.getByRole("link", { name: "Create an account" })).toBeVisible();
});
