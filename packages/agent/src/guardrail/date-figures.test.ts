import { describe, expect, it } from "vitest";
import { extractFigures, normalizeText } from "./figures.js";

/** Dates as "2026-12-18" with ? for parts left out, times as "@870" (minutes since midnight). */
const read = (text: string) =>
  extractFigures(normalizeText(text)).flatMap((figure) => {
    if (figure.kind === "date") return [`${figure.year ?? "?"}-${figure.month}-${figure.day ?? "?"}`];
    if (figure.kind === "time") return [`@${figure.minuteOfDay}`];
    return [];
  });

describe("reading dates", () => {
  it.each([
    ["2026-12-18", "2026-12-18"],
    ["18 December 2026", "2026-12-18"],
    ["18 Dec 2026", "2026-12-18"],
    ["18th of December", "?-12-18"],
    ["Friday 18 December", "?-12-18"],
    ["December 18, 2026", "2026-12-18"],
    ["Dec 3rd", "?-12-3"],
    ["Dec. 3", "?-12-3"],
    ["December 2026", "2026-12-?"],
    ["5 May", "?-5-5"],
    ["18/12/2026", "2026-12-18"],
    ["05/12/26", "2026-12-5"],
  ])("reads %j", (text, expected) => {
    expect(read(`It was due ${text}.`)).toEqual([expected]);
  });

  it.each([
    ["14 to 18 December", ["?-12-14", "?-12-18"]],
    ["14–18 December 2026", ["2026-12-14", "2026-12-18"]],
    ["December 14 to 18", ["?-12-14", "?-12-18"]],
    ["28 November to 18 December", ["?-11-28", "?-12-18"]],
    ["December 1 - December 18, 2026", ["?-12-1", "2026-12-18"]],
  ])("reads both ends of %j", (text, expected) => {
    expect(read(`From ${text}.`)).toEqual(expected);
  });

  it("leaves the full stop after a date to the sentence", () => {
    expect(extractFigures("It was due 18 December.")[0]!.text).toBe("18 December");
    expect(extractFigures("It came at 2:30 pm.")[0]!.text).toBe("2:30 pm");
  });

  it("does not take the verb may for a month", () => {
    expect(read("It may 5 times out of ten")).toEqual([]);
  });

  it("does not find months inside words", () => {
    expect(read("3 Marches and 4 Mayors")).toEqual([]);
  });
});

describe("reading times", () => {
  it.each([
    ["14:30", 870],
    ["14:30:15", 870],
    ["2:30 pm", 870],
    ["2:30PM", 870],
    ["8am", 480],
    ["8 a.m.", 480],
    ["12 am", 0],
    ["12:05 pm", 725],
  ])("reads %j", (text, minutes) => {
    expect(read(`Paid at ${text} by card`)).toEqual([`@${minutes}`]);
  });
});
