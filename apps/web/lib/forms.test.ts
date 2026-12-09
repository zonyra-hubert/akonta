import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseFormData, pickValues } from "./forms";

const schema = z.object({
  name: z.string().trim().min(1, "Required"),
  age: z.coerce.number().int().optional(),
});

function form(entries: Record<string, string | string[] | Blob>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) {
    for (const item of Array.isArray(value) ? value : [value]) data.append(key, item);
  }
  return data;
}

describe("parseFormData", () => {
  it("returns parsed data on success", () => {
    expect(parseFormData(schema, form({ name: " Ama ", age: "31" }))).toEqual({
      success: true,
      data: { name: "Ama", age: 31 },
    });
  });

  it("returns errors keyed by field on failure", () => {
    const result = parseFormData(schema, form({ name: "  " }));
    expect(result).toEqual({ success: false, fieldErrors: { name: ["Required"] } });
  });

  it("ignores fields the schema does not declare", () => {
    const result = parseFormData(schema, form({ name: "Ama", businessId: "someone-else" }));
    expect(result).toEqual({ success: true, data: { name: "Ama" } });
  });

  it("keeps the first value when a key is repeated", () => {
    const result = parseFormData(schema, form({ name: ["Ama", "Kofi"] }));
    expect(result.success && result.data.name).toBe("Ama");
  });

  it("treats an uploaded file as a missing value", () => {
    const result = parseFormData(schema, form({ name: new Blob(["Ama"]) }));
    expect(result.success).toBe(false);
  });
});

describe("pickValues", () => {
  it("returns only the requested string fields", () => {
    const data = form({ name: "Ama", email: "ama@example.com", password: "secret" });
    expect(pickValues(data, ["name", "email"])).toEqual({ name: "Ama", email: "ama@example.com" });
  });
});
