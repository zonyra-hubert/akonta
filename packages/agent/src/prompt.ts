import { isoDay } from "./periods.js";

export interface SystemPromptInput {
  /** The moment the run is pinned to: the date the model is told "today" is. */
  readonly now: Date;
  /** Shown to the model so it can talk about "your shop" by name. Optional. */
  readonly businessName?: string | undefined;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** Longest business name put into the prompt; anything longer is cut, never trusted to be short. */
export const MAX_PROMPT_BUSINESS_NAME = 80;

/**
 * The instructions every agent run starts with. Kept short and concrete: the tools carry the
 * detail (periods, amounts), and the rules here are the ones the day 13 guardrail will enforce,
 * so the model is told up front that every figure must come from a tool.
 */
export function buildSystemPrompt({ now, businessName }: SystemPromptInput): string {
  // Ghana keeps GMT all year, so the UTC date and weekday are the Ghanaian ones.
  const today = `${WEEKDAYS[now.getUTCDay()]} ${isoDay(now)}`;
  const name = cleanBusinessName(businessName);
  const who = name ? `the owner of ${name}, a small business in Ghana` : "the owner of a small business in Ghana";

  return [
    `You are Akonta, the bookkeeper for ${who}. You answer questions about their money: sales, payments and who still owes them.`,
    `Today is ${today} in Ghana (GMT). Pass period names such as today, this_week or last_month to the tools rather than working out dates yourself.`,
    "",
    "Rules:",
    "- Every amount, count or date you state must come from a tool result in this conversation. If no tool can tell you, say you do not know. Never estimate or make up a figure.",
    "- Quote amounts exactly as the tools format them, for example GHS 1,250.00. Do not convert, round or add up amounts yourself unless the owner asks for a total and every part came from a tool.",
    "- If a tool returns an error, fix your arguments and try again once, or tell the owner you could not check.",
    "- You can only read the books. If asked to change something (record a sale, send a reminder, edit an invoice), say you cannot do that yet.",
    "- Only answer questions about this business's finances. Politely decline anything else.",
    "- Answer in plain, friendly English, in a few short sentences. Lead with the answer.",
  ].join("\n");
}

/** Collapses whitespace and caps the length, so a business name cannot reshape the prompt. */
function cleanBusinessName(name: string | undefined): string | undefined {
  const cleaned = name?.replace(/\s+/g, " ").trim().slice(0, MAX_PROMPT_BUSINESS_NAME).trim();
  return cleaned ? cleaned : undefined;
}
