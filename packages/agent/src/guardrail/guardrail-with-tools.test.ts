import { describe, expect, it } from "vitest";
import { BUSINESS_A, FIXTURE, FIXTURE_NOW } from "../testing/fixture.js";
import { InMemoryAgentDataSource } from "../testing/in-memory-data-source.js";
import { createToolbox } from "../toolbox.js";
import { checkAnswer } from "./check-answer.js";
import { collectEvidence } from "./evidence.js";

/**
 * The check against what the real tools return for the shared fixture, rather than hand-written
 * results: if a tool's output changes shape, these fail before owners see good answers refused.
 */

type Call = readonly [name: string, input: unknown];

async function check(question: string, calls: readonly Call[], answer: string) {
  const toolbox = createToolbox();
  const context = { businessId: BUSINESS_A, now: FIXTURE_NOW, data: new InMemoryAgentDataSource(FIXTURE) };
  const toolCalls = await Promise.all(calls.map(async ([name, input]) => ({ result: await toolbox.run(name, input, context) })));
  expect(toolCalls.map(({ result }) => result.ok)).toEqual(calls.map(() => true));
  return checkAnswer(answer, collectEvidence({ toolCalls, now: FIXTURE_NOW, question }));
}

const THIS_WEEK: Call = ["get_revenue", { period: "this_week" }];
const LAST_WEEK: Call = ["get_revenue", { period: "last_week" }];
const UNPAID: Call = ["list_unpaid_invoices", {}];

describe("honest answers from the real tools pass", () => {
  it.each<[string, readonly Call[], string]>([
    ["How much did I make this week?", [THIS_WEEK], "You made GHS 330.00 this week (14 to 18 December)."],
    [
      "How do this week and last week compare?",
      [THIS_WEEK, LAST_WEEK],
      "You made GHS 330.00 this week and GHS 0.00 last week (7-13 December).",
    ],
    ["And the last 7 days?", [["get_revenue", { period: "last_7_days" }]], "Over the last seven days you made GHS 330.00."],
    [
      "Who still owes me?",
      [UNPAID],
      [
        "You are owed GHS 820.00 across three invoices:",
        "1. Ama Mensah: GHS 500.00 (INV-0001), 8 days overdue since 10 December",
        "2. Kofi Boateng: GHS 200.00 of GHS 300.00 (INV-0002), due 25 December",
        "3. Esi Owusu: GHS 120.00 (INV-0003), no due date",
      ].join("\n"),
    ],
    [
      "Has Kofi paid?",
      [["find_payment", { payer: "kofi", status: "success" }]],
      "Yes. Kofi Boateng paid GHS 100.00 by mobile money on 17 December at 8:00 am (AKN-1002). After a GHS 1.95 fee you get GHS 98.05.",
    ],
    ["Did anyone pay GHS 750?", [["find_payment", { amount_ghs: 750 }]], "No, there is no payment of GHS 750.00 in your books."],
  ])("%s", async (question, calls, answer) => {
    expect(await check(question, calls, answer)).toEqual({ grounded: true, unsupported: [] });
  });
});

describe("made-up figures are caught", () => {
  it.each<[string, readonly Call[], string, readonly string[]]>([
    // Another business's sale, which no tool here can return.
    ["How much did I make this week?", [THIS_WEEK], "You made GHS 777.00 this week.", ["GHS 777.00"]],
    ["How do the weeks compare?", [THIS_WEEK, LAST_WEEK], "Up 100% on last week.", ["100%"]],
    ["Who still owes me?", [UNPAID], "Four customers owe you GHS 820.00.", ["4"]],
    ["Who still owes me?", [UNPAID], "Ama Mensah owes GHS 500.00 on INV-0009.", ["INV-0009"]],
    ["Who still owes me?", [UNPAID], "Ama and Kofi owe GHS 700.00 between them.", ["GHS 700.00"]],
    // The tool searched for 750, but the search is the model's claim, not the books'.
    ["Did anyone pay GHS 750?", [["find_payment", { amount_ghs: 750 }]], "Yes, GHS 750.00 came in.", ["GHS 750.00"]],
  ])("%s -> %s", async (question, calls, answer, unsupported) => {
    expect(await check(question, calls, answer)).toEqual({ grounded: false, unsupported });
  });
});
