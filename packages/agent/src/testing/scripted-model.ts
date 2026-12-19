import type {
  ModelClient,
  ModelRequest,
  ModelResponse,
  ModelStopReason,
  TextBlock,
  ToolUseBlock,
} from "../model.js";

/** One scripted turn: a fixed reply, or a function of the request (to fail, hang or inspect). */
export type ScriptedTurn = ModelResponse | ((request: ModelRequest, signal: AbortSignal) => Promise<ModelResponse>);

/**
 * A {@link ModelClient} that plays back replies in order and records what it was sent. Copies
 * each request, because the loop keeps appending to the same transcript array.
 */
export class ScriptedModel implements ModelClient {
  readonly requests: ModelRequest[] = [];
  private readonly turns: ScriptedTurn[];

  constructor(turns: readonly ScriptedTurn[]) {
    this.turns = [...turns];
  }

  async createMessage(request: ModelRequest, { signal }: { signal: AbortSignal }): Promise<ModelResponse> {
    this.requests.push({ ...request, messages: [...request.messages] });
    const turn = this.turns.shift();
    if (!turn) throw new Error(`ScriptedModel ran out of turns at call ${this.requests.length}`);
    return typeof turn === "function" ? turn(request, signal) : turn;
  }
}

const USAGE = { inputTokens: 100, outputTokens: 20 };

/** A reply that ends the turn with text. */
export function says(text: string, stopReason: ModelStopReason = "end_turn"): ModelResponse {
  const content: TextBlock[] = [{ type: "text", text }];
  return { content, stopReason, usage: USAGE };
}

/** A reply that asks for one or more tools, optionally with some text first. */
export function callsTools(
  calls: readonly { id: string; name: string; input: unknown }[],
  text?: string,
): ModelResponse {
  const toolUses: ToolUseBlock[] = calls.map((call) => ({ type: "tool_use", ...call }));
  return {
    content: [...(text === undefined ? [] : [{ type: "text" as const, text }]), ...toolUses],
    stopReason: "tool_use",
    usage: USAGE,
  };
}
