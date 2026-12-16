/** How revenue compares with the same stretch of the period before. */
export type RevenueChange =
  | { readonly kind: "up" | "down"; /** Rounded; 0 means under 1%. */ readonly percent: number }
  | { readonly kind: "same" }
  /** Nothing was made by this point last time, so a percentage would mean nothing. */
  | { readonly kind: "no-baseline" };

/**
 * Compares two pesewa totals.
 *
 * A previous total of zero or less (refunds outweighed sales) gives no percentage: dividing by
 * it would show an infinite or upside-down change.
 */
export function compareRevenue(currentPesewas: number, previousPesewas: number): RevenueChange {
  if (previousPesewas <= 0) return { kind: "no-baseline" };
  const difference = currentPesewas - previousPesewas;
  if (difference === 0) return { kind: "same" };
  return {
    kind: difference > 0 ? "up" : "down",
    percent: Math.round((Math.abs(difference) / previousPesewas) * 100),
  };
}
