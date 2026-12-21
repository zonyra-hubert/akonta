import { describe, expect, it } from "vitest";
import { money } from "../money.js";
import type { ToolResult } from "../toolbox.js";
import { checkAnswer } from "./check-answer.js";
import { collectEvidence } from "./evidence.js";

const NOW = new Date("2026-12-18T14:30:00.000Z");
const FOUND_NOTHING: ToolResult = { ok: true, tool: "find_payment", output: { payments: [], total_count: 0 } };
const REVENUE: ToolResult = { ok: true, tool: "get_revenue", output: { revenue: money(33_000) } };

function check(question: string, answer: string, results: readonly ToolResult[] = [FOUND_NOTHING, REVENUE]) {
  return checkAnswer(answer, collectEvidence({ toolCalls: results.map((result) => ({ result })), now: NOW, question }));
}

describe("denying a figure from the question", () => {
  it.each([
    ["Did Kofi pay GHS 500?", "I found no payment of GHS 500.00 from Kofi."],
    ["Did Kofi pay 500?", "Kofi hasn't paid GHS 500.00."],
    ["Did Kofi pay five hundred cedis?", "I could not find a payment of GHS 500."],
    ["Did I make GHS 5,000 today?", "No, you did not make GHS 5,000 today, you made GHS 330.00."],
    ["Has INV-0099 been paid?", "There is no invoice INV-0099."],
    ["Did anyone pay on 3 December?", "Nobody paid on 3 December."],
    ["Did I get 40 payments?", "You didn't get 40 payments."],
  ])("%s -> %s", (question, answer) => {
    expect(check(question, answer)).toEqual({ grounded: true, unsupported: [] });
  });

  it.each([
    ["confirming it", "Yes, Kofi paid GHS 500.00."],
    ["a no that corrects something else", "No, you made GHS 500.00."],
    ["a denial in the clause before", "I am not sure, but you made GHS 500.00."],
    ["a denial joined with and", "You did not make a loss and you made GHS 500.00."],
    ["a denial after a dash", "No loss today - you made GHS 500.00."],
    ["not only", "You made not only GHS 500.00."],
    ["didn't make less than", "You didn't make less than GHS 500.00."],
    ["no less than", "You made no less than GHS 500.00."],
  ])("is not a way in for %s", (_label, answer) => {
    expect(check("Did Kofi pay GHS 500?", answer)).toEqual({ grounded: false, unsupported: ["GHS 500.00"] });
  });

  it("only covers figures the owner asked about", () => {
    expect(check("Did Kofi pay GHS 500?", "I found no payment of GHS 600.00.").unsupported).toEqual(["GHS 600.00"]);
  });

  it("needs the books to have been checked first", () => {
    expect(check("Did Kofi pay GHS 500?", "Kofi has not paid GHS 500.00.", []).grounded).toBe(false);
    const failed: ToolResult = { ok: false, tool: "find_payment", error: { code: "TOOL_FAILED", message: "down" } };
    expect(check("Did Kofi pay GHS 500?", "Kofi has not paid GHS 500.00.", [failed]).grounded).toBe(false);
  });

  it("does not let the answer add a year the owner never gave", () => {
    expect(check("Did anyone pay on 3 December?", "Nobody paid on 3 December 2024.").unsupported).toEqual(["3 December 2024"]);
  });
});
