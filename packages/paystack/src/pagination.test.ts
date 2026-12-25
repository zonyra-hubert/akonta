import { describe, expect, it, vi } from "vitest";
import { PaystackError } from "./errors.js";
import { collectPages } from "./pagination.js";
import type { PaystackPage } from "./settlements.js";

/** Serves `items` in pages of `perPage`, like a Paystack list endpoint. */
function pagesOf<T>(items: readonly T[], perPage: number) {
  return vi.fn(async (page: number): Promise<PaystackPage<T>> => ({
    items: items.slice((page - 1) * perPage, page * perPage),
    page,
    pageCount: Math.ceil(items.length / perPage),
  }));
}

describe("collectPages", () => {
  it("returns every item across pages, in order", async () => {
    const fetchPage = pagesOf([1, 2, 3, 4, 5], 2);
    await expect(collectPages(fetchPage)).resolves.toEqual([1, 2, 3, 4, 5]);
    expect(fetchPage.mock.calls.map(([page]) => page)).toEqual([1, 2, 3]);
  });

  it("asks for one page when the list is empty", async () => {
    const fetchPage = pagesOf<number>([], 100);
    await expect(collectPages(fetchPage)).resolves.toEqual([]);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it("stops at an empty page even if the page count says there is more", async () => {
    const fetchPage = vi.fn(async (page: number): Promise<PaystackPage<number>> => ({
      items: page === 1 ? [1] : [],
      page,
      pageCount: 10,
    }));
    await expect(collectPages(fetchPage)).resolves.toEqual([1]);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it("fails instead of returning part of a list longer than the cap", async () => {
    const fetchPage = pagesOf([1, 2, 3, 4, 5], 1);
    const error = await collectPages(fetchPage, { maxPages: 3 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PaystackError);
    expect((error as PaystackError).code).toBe("TOO_MANY_PAGES");
    expect(fetchPage).toHaveBeenCalledTimes(3);
  });

  it("reads exactly maxPages pages without failing", async () => {
    await expect(collectPages(pagesOf([1, 2, 3], 1), { maxPages: 3 })).resolves.toEqual([1, 2, 3]);
  });

  it("stops between pages once the signal aborts", async () => {
    const controller = new AbortController();
    const fetchPage = vi.fn(async (page: number): Promise<PaystackPage<number>> => {
      controller.abort(new Error("cancelled"));
      return { items: [page], page, pageCount: 3 };
    });
    await expect(collectPages(fetchPage, { signal: controller.signal })).rejects.toThrow("cancelled");
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it("passes a page failure straight through", async () => {
    const failure = new PaystackError("UNAVAILABLE", "down");
    await expect(collectPages(async () => Promise.reject(failure))).rejects.toBe(failure);
  });
});
