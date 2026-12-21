import { describe, expect, it } from "vitest";
import { extractFigures, normalizeText } from "./figures.js";

const read = (text: string) => extractFigures(normalizeText(text));

/** Each figure as "kind:what it says". */
const summary = (text: string) =>
  read(text).map((figure) => {
    switch (figure.kind) {
      case "money":
        return `money:${figure.pesewas}`;
      case "number":
        return `number:${figure.value}`;
      case "other":
        return `${figure.what}:${figure.text}`;
      default:
        return `${figure.kind}:${figure.text}`;
    }
  });

describe("extractFigures", () => {
  it("finds nothing in an answer without figures", () => {
    expect(read("Hello! Ask me about your sales, payments or invoices.")).toEqual([]);
    expect(read("")).toEqual([]);
  });

  it("reads each figure once, as its most specific kind, in reading order", () => {
    expect(summary("On 18 December at 14:30, 3 customers paid GHS 330.00 for INV-0001, up 20%.")).toEqual([
      "date:18 December",
      "time:14:30",
      "number:3",
      "money:33000",
      "reference:INV-0001",
      "percentage:20%",
    ]);
  });

  it.each([
    ["3 invoices", "number:3"],
    ["three invoices", "number:3"],
    ["1,234 payments", "number:1234"],
    ["3 thousand payments", "number:3000"],
    ["a 7-day stretch", "number:7"],
    ["-20.00", "number:-20"],
    ["in 2026", "number:2026"],
  ])("reads the plain number in %j", (text, expected) => {
    expect(summary(text)).toEqual([expected]);
  });

  it("notices a number written like money", () => {
    const [bare, count] = read("You made 330.00 from 330 sales");
    expect(bare).toMatchObject({ value: 330, looksLikeMoney: true });
    expect(count).toMatchObject({ value: 330, looksLikeMoney: false });
  });

  it.each(["$50", "USD 50", "50 dollars", "€1,000", "5k naira"])("reports %j as another currency", (text) => {
    expect(summary(`That is ${text}.`)).toEqual([`currency:${text}`]);
  });

  it.each(["20%", "12.5 percent", "20 per cent"])("reports %j as a percentage", (text) => {
    expect(summary(`Up ${text}.`)).toEqual([`percentage:${text}`]);
  });

  it.each(["INV-0001", "AKN-1A2B3C", "akt_test_9", "ama24", "Q4", "3x"])("reports %j as one reference", (text) => {
    expect(summary(`See ${text} for more.`)).toEqual([`reference:${text}`]);
  });

  it("still reports digits it cannot read", () => {
    expect(summary("You made ٣٣٠ today")).toEqual(["numeral:٣٣٠"]);
    expect(summary("You made ½ of it")).toEqual(["number:1", "number:2"]);
  });

  it("never lets a badly grouped number through as a smaller one", () => {
    expect(summary("GHS 1,2345")).not.toEqual(["money:12345"]);
    expect(summary("GHS 1,2345").length).toBeGreaterThan(1);
  });

  it("ignores the numbers of a numbered list", () => {
    expect(summary("Unpaid:\n1. Ama\n2. Kofi\n  3) Esi")).toEqual([]);
  });

  it("does not take a figure that starts a line for a list number", () => {
    expect(summary("You made\n50. Well done.")).toEqual(["number:50"]);
    expect(summary("1. Ama\n7. Kofi")).toEqual(["number:7"]);
  });

  it("points at each figure in the normalized text", () => {
    const text = "Ama paid GHS 5.00, then 3 more";
    for (const figure of extractFigures(text)) {
      expect(text.slice(figure.index)).toMatch(new RegExp(`^\\s?${figure.text}`));
    }
  });
});
