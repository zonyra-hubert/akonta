import type { ScriptedTurn } from "./fakes/anthropic.js";

/** The question the journey asks, as the owner types it. */
export const REVENUE_QUESTION = "How much did I make today?";

interface RevenueOutput {
  readonly revenue: { readonly formatted: string };
}

/**
 * What the stand-in model does in the journey: check today's revenue with the real tool, then
 * quote the figure the tool returned. The figure is never in the script, so the answer is right
 * only if the payment really reached the ledger.
 */
export const JOURNEY_SCRIPT: readonly ScriptedTurn[] = [
  {
    question: /how much did i make today/i,
    tool: { name: "get_revenue", input: { period: "today" } },
    answer: (output) => `You made ${(output as RevenueOutput).revenue.formatted} today, from your Paystack sales.`,
  },
];
