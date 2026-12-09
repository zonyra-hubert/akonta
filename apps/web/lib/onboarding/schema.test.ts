import { describe, expect, it } from "vitest";
import { createBusinessSchema } from "./schema";

describe("createBusinessSchema", () => {
  it("accepts a name and defaults the currency to GHS", () => {
    expect(createBusinessSchema.parse({ name: "Ama's Kitchen" })).toEqual({
      name: "Ama's Kitchen",
      currency: "GHS",
    });
  });

  it("trims and collapses whitespace in the name", () => {
    expect(createBusinessSchema.parse({ name: "  Ama's \t  Kitchen \n" }).name).toBe("Ama's Kitchen");
  });

  it("accepts names in other scripts and with digits", () => {
    expect(createBusinessSchema.safeParse({ name: "Ɔkɔmfo Anɔkye Stores" }).success).toBe(true);
    expect(createBusinessSchema.safeParse({ name: "24/7 Mart" }).success).toBe(true);
  });

  it.each([
    ["a missing name", undefined],
    ["a blank name", "    "],
    ["a one-character name", "A"],
    ["a name over 80 characters", "A".repeat(81)],
    ["punctuation only", "-- !!"],
    ["control characters", "Ama\u0007 Kitchen"],
  ])("rejects %s", (_label, name) => {
    expect(createBusinessSchema.safeParse({ name }).success).toBe(false);
  });

  it("measures length after collapsing whitespace", () => {
    expect(createBusinessSchema.safeParse({ name: `A${" ".repeat(100)}B` }).success).toBe(true);
  });

  it("rejects currencies other than GHS", () => {
    const result = createBusinessSchema.safeParse({ name: "Ama's Kitchen", currency: "USD" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["currency"]);
  });
});
