import { PaystackError } from "./errors.js";
import type { PaystackPage } from "./settlements.js";

/** Default cap on pages walked by {@link collectPages}: 50 pages of 100 rows. */
export const DEFAULT_MAX_PAGES = 50;

export interface CollectPagesOptions {
  /** Stop with an error rather than walk more pages than this. */
  readonly maxPages?: number;
  /** Checked before each page, so a long walk can be cancelled. */
  readonly signal?: AbortSignal;
}

/**
 * Walks a Paystack list from page 1 to its last page and returns every item in order.
 *
 * The cap guards against a list that never ends (a page count that keeps growing, or a bug
 * that repeats a page): it is an error rather than a silent truncation, because callers such
 * as reconciliation must never mistake part of a list for all of it.
 *
 * @throws PaystackError TOO_MANY_PAGES when the list is longer than `maxPages`.
 */
export async function collectPages<T>(
  fetchPage: (page: number) => Promise<PaystackPage<T>>,
  { maxPages = DEFAULT_MAX_PAGES, signal }: CollectPagesOptions = {},
): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; ; page += 1) {
    signal?.throwIfAborted();
    if (page > maxPages) {
      throw new PaystackError("TOO_MANY_PAGES", `Paystack list is longer than ${maxPages} pages.`);
    }
    const result = await fetchPage(page);
    items.push(...result.items);
    // An empty page also ends the walk, in case pageCount is wrong.
    if (page >= result.pageCount || result.items.length === 0) return items;
  }
}
