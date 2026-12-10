import { REFERENCE_PATTERN } from "@akonta/paystack";
import { describe, expect, it } from "vitest";
import { generatePaymentReference } from "./reference.js";

describe("generatePaymentReference", () => {
  it("is prefixed and only uses characters Paystack accepts", () => {
    const reference = generatePaymentReference();
    expect(reference).toMatch(/^akt-[0-9a-z]+-[0-9a-f]{20}$/);
    expect(REFERENCE_PATTERN.test(reference)).toBe(true);
    expect(reference).not.toContain("_");
  });

  it("never repeats across many calls", () => {
    const references = new Set(Array.from({ length: 5_000 }, () => generatePaymentReference()));
    expect(references.size).toBe(5_000);
  });

  it("sorts by creation time", () => {
    const earlier = generatePaymentReference(new Date("2026-12-10T08:00:00Z"));
    const later = generatePaymentReference(new Date("2026-12-10T09:00:00Z"));
    expect(earlier.split("-")[1]! < later.split("-")[1]!).toBe(true);
  });
});
