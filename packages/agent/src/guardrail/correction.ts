import type { ConversationMessage } from "../model.js";

/** Most figures quoted back; past this the model has the idea. */
const MAX_FIGURES_LISTED = 10;

/**
 * The turn sent back to the model when its answer failed the check: what was wrong and the ways
 * out. It has to be a user turn, the only kind the API accepts here, so it says it is not the
 * owner speaking or the model would answer it with an apology the owner never asked for.
 */
export function correctionRequest(unsupported: readonly string[]): ConversationMessage {
  const listed = unsupported.slice(0, MAX_FIGURES_LISTED).join("; ");
  return {
    role: "user",
    content: [
      "[Automatic check, not the owner] Your answer was not shown, because no tool result in this run contains these figures:",
      listed,
      "Answer the owner's question again without mentioning this check. Call a tool if one can give you the figure. Otherwise leave it out or say you do not know. Use only figures exactly as the tools returned them: no totals, differences, percentages or rounding of your own.",
    ].join("\n"),
  };
}
