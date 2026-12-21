import { describe, expect, it } from "vitest";
import { spellOutToDigits } from "./number-words.js";

describe("spellOutToDigits", () => {
  it.each([
    ["three unpaid invoices", "3 unpaid invoices"],
    ["Twelve payments", "12 payments"],
    ["zero sales", "0 sales"],
    ["forty-two days", "42 days"],
    ["twenty one customers", "21 customers"],
    ["two hundred cedis", "200 cedis"],
    ["a hundred cedis", "100 cedis"],
    ["two hundred and fifty cedis", "250 cedis"],
    ["one thousand, two hundred and thirty-four cedis", "1234 cedis"],
    ["three million five hundred thousand cedis", "3500000 cedis"],
    ["two thousand and five", "2005"],
  ])("reads %j as %j", (text, expected) => {
    expect(spellOutToDigits(text)).toBe(expected);
  });

  it("keeps separate numbers separate", () => {
    expect(spellOutToDigits("two or three, maybe four")).toBe("2 or 3, maybe 4");
    expect(spellOutToDigits("two and three")).toBe("2 and 3");
  });

  it("counts a lone one only in front of something the books hold", () => {
    expect(spellOutToDigits("You have one unpaid invoice")).toBe("You have 1 unpaid invoice");
    expect(spellOutToDigits("one customer owes you")).toBe("1 customer owes you");
    for (const text of ["Try another one.", "one of your invoices", "Ask one thing at a time"]) {
      expect(spellOutToDigits(text)).toBe(text);
    }
  });

  it("leaves words that merely contain a number word", () => {
    const text = "Often someone's weight is written in a thousandth of a stone";
    expect(spellOutToDigits(text)).toBe(text);
  });

  it("leaves a scale word that follows digits for the figure readers", () => {
    expect(spellOutToDigits("GHS 1.2 million")).toBe("GHS 1.2 million");
  });
});
