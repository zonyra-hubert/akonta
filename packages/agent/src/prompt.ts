import { isoDay } from "./periods.js";

export interface SystemPromptInput {
  /** The moment the run is pinned to: the date the model is told "today" is. */
  readonly now: Date;
  /** Shown to the model so it can talk about "your shop" by name. Optional. */
  readonly businessName?: string | undefined;
  /**
   * True when the run offers the write tools and the chat shows approval cards. Off by default,
   * so the model only offers changes where the owner can actually approve them.
   */
  readonly canProposeChanges?: boolean;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** Longest business name put into the prompt; anything longer is cut, never trusted to be short. */
export const MAX_PROMPT_BUSINESS_NAME = 80;

/**
 * The instructions every agent run starts with. Kept short and concrete: the tools carry the
 * detail (periods, amounts), and the rules on figures are the ones `checkAnswer` enforces, so
 * the model knows up front what would get its answer sent back.
 */
export function buildSystemPrompt({ now, businessName, canProposeChanges = false }: SystemPromptInput): string {
  // Ghana keeps GMT all year, so the UTC date and weekday are the Ghanaian ones.
  const today = `${WEEKDAYS[now.getUTCDay()]} ${isoDay(now)}`;
  const name = cleanBusinessName(businessName);
  const who = name ? `the owner of ${name}, a small business in Ghana` : "the owner of a small business in Ghana";

  return [
    `You are Akonta, the bookkeeper for ${who}. You answer questions about their money: sales, payments and who still owes them.`,
    `Today is ${today} in Ghana (GMT). Pass period names such as today, this_week or last_month to the tools rather than working out dates yourself.`,
    "",
    "Rules:",
    "- Every amount, count, date and time you state must come from a tool result for this question. Earlier answers in the conversation do not count: look the figure up again. If no tool can tell you, say you do not know. Never estimate or make up a figure.",
    "- Quote amounts exactly as the tools format them, for example GHS 1,250.00. Do not convert or round them.",
    "- Do no arithmetic: no totals, differences, averages or percentages of your own. Use a total only if a tool returned it. To compare two periods, give both amounts and say which is higher.",
    "- Your answer is checked before the owner sees it, and one with a figure no tool returned is not shown.",
    "- If a tool returns an error, fix your arguments and try again once, or tell the owner you could not check.",
    ...(canProposeChanges ? PROPOSAL_RULES : READ_ONLY_RULES),
    "- Only answer questions about this business's finances. Politely decline anything else.",
    "- Answer in plain, friendly English, in a few short sentences. Lead with the answer.",
  ].join("\n");
}

const READ_ONLY_RULES = [
  "- You can only read the books. If asked to change something (record a sale, send a reminder, edit an invoice), say you cannot do that yet.",
];

/** Mirrors what the write tools enforce, so the model asks first instead of being refused. */
const PROPOSAL_RULES = [
  "- You can prepare two changes: a new invoice to an existing customer (create_invoice) and an email reminder about an unpaid invoice (send_reminder). Nothing happens until the owner presses Approve on the card in the chat, so say the change is ready for them to approve. Never say it was done.",
  "- Only prepare what the owner asked for, with the amount, customer and due date they gave. If any of these is missing or unclear, ask them; do not fill it in yourself.",
  "- If a write tool says a customer or invoice cannot be used, pass its explanation on to the owner instead of trying something else.",
  "- You cannot make any other change (record a sale, edit or cancel an invoice, refund a payment). Say you cannot do that yet.",
];

/** Collapses whitespace and caps the length, so a business name cannot reshape the prompt. */
function cleanBusinessName(name: string | undefined): string | undefined {
  const cleaned = name?.replace(/\s+/g, " ").trim().slice(0, MAX_PROMPT_BUSINESS_NAME).trim();
  return cleaned ? cleaned : undefined;
}
