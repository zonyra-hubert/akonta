import { describe, expect, it } from "vitest";
import { correctionRequest } from "./correction.js";

describe("correctionRequest", () => {
  it("names the figures, and says the owner did not write it", () => {
    const { role, content } = correctionRequest(["GHS 5.00", "20%"]);
    expect(role).toBe("user");
    expect(content).toContain("GHS 5.00; 20%");
    expect(content).toContain("not the owner");
  });

  it("does not grow with the number of figures", () => {
    const content = correctionRequest(Array.from({ length: 200 }, (_, i) => `GHS ${i}.00`)).content as string;
    expect(content).toContain("GHS 9.00");
    expect(content).not.toContain("GHS 10.00");
  });
});
