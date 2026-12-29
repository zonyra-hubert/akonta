import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError, listen, readJson, sendJson, type RunningServer } from "./http.js";

/**
 * A stand-in for the Anthropic Messages API (`POST /v1/messages`, non-streaming) that plays a
 * script instead of thinking, so the end-to-end run needs no Anthropic key and costs nothing. The API reaches it through ANTHROPIC_BASE_URL with the real SDK,
 * so everything around the model is exercised for real: the agent loop, the tools reading the
 * ledger, the guardrail checking each figure, and the stream to the browser.
 *
 * Each scripted turn says which tool the "model" calls for a question and how it words the
 * answer from that tool's actual result. The answer is computed from what the tool returned,
 * never written into the script, so a test only passes when the books really hold the figure.
 */

export interface ScriptedTurn {
  /** Matched against the owner's latest question. */
  readonly question: RegExp;
  /** The tool the model calls first. */
  readonly tool: { readonly name: string; readonly input: Record<string, unknown> };
  /** The final answer, written from the tool's parsed JSON output. */
  readonly answer: (output: unknown) => string;
}

/** What the model says to anything the script does not cover. It states no figures. */
export const UNSCRIPTED_ANSWER = "I can only answer the questions this test scripted.";
/** What the model says when its tool call failed. */
export const TOOL_FAILED_ANSWER = "I could not check your books just now. Please ask again in a moment.";

type Block = { readonly type: string; readonly [key: string]: unknown };

interface Message {
  readonly role: "user" | "assistant";
  readonly content: string | readonly Block[];
}

export interface MessagesRequest {
  readonly model: string;
  readonly max_tokens: number;
  readonly system?: unknown;
  readonly messages: readonly Message[];
  readonly tools?: readonly { readonly name: string }[];
}

export interface FakeAnthropicOptions {
  readonly script: readonly ScriptedTurn[];
}

export interface FakeAnthropic {
  handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void>;
  /** Every Messages request received, oldest first. */
  requests(): readonly MessagesRequest[];
}

export function createFakeAnthropic({ script }: FakeAnthropicOptions): FakeAnthropic {
  const received: MessagesRequest[] = [];

  async function createMessage(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Like the real API, a credential is required (an `x-api-key`, or a Bearer token, which the
    // SDK sends instead when ANTHROPIC_AUTH_TOKEN is set); unlike it, any value will do, so no
    // real key is ever needed. The value is never read or kept.
    if (!req.headers["x-api-key"] && !/^Bearer \S+$/.test(req.headers.authorization ?? "")) {
      return anthropicError(res, 401, "authentication_error", "x-api-key header is required");
    }
    if (!req.headers["anthropic-version"]) {
      return anthropicError(res, 400, "invalid_request_error", "anthropic-version header is required");
    }
    const body = await readJson(req);
    const problem = requestProblem(body);
    if (problem) return anthropicError(res, 400, "invalid_request_error", problem);
    const request = body as MessagesRequest;
    received.push(request);
    sendJson(res, 200, toMessage(request.model, reply(request, script)));
  }

  return {
    async handle(req, res, url) {
      if (req.method === "POST" && url.pathname === "/v1/messages") return createMessage(req, res);
      throw new HttpError(404, `The fake Anthropic API does not serve ${req.method} ${url.pathname}`);
    },
    requests: () => [...received],
  };
}

type Reply =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "tool_use"; readonly name: string; readonly input: Record<string, unknown> };

/**
 * The script's next move. A question gets its tool call; the tool's result gets the answer
 * worded from it. Anything else (a question the script does not know, a tool it was not
 * offered, a guardrail correction) gets an answer with no figures in it.
 */
export function reply(request: MessagesRequest, script: readonly ScriptedTurn[]): Reply {
  const turn = scriptedTurn(request.messages, script);
  const last = request.messages.at(-1);
  if (!turn || last?.role !== "user") return { kind: "text", text: UNSCRIPTED_ANSWER };

  const results = blocks(last).filter((block) => block.type === "tool_result");
  if (results.length === 0) {
    // The guardrail sent an answer back: say nothing the books would have to support.
    if (isCorrection(last)) return { kind: "text", text: UNSCRIPTED_ANSWER };
    const offered = request.tools?.some((tool) => tool.name === turn.tool.name) ?? false;
    if (!offered) return { kind: "text", text: UNSCRIPTED_ANSWER };
    return { kind: "tool_use", name: turn.tool.name, input: turn.tool.input };
  }

  const [result] = results;
  if (result?.is_error === true || typeof result?.content !== "string") return { kind: "text", text: TOOL_FAILED_ANSWER };
  return { kind: "text", text: turn.answer(JSON.parse(result.content)) };
}

/** The turn for the owner's latest question: the last user message written as text. */
function scriptedTurn(messages: readonly Message[], script: readonly ScriptedTurn[]): ScriptedTurn | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!;
    if (message.role !== "user" || isCorrection(message)) continue;
    const text = blocks(message)
      .filter((block) => block.type === "text")
      .map((block) => String(block.text))
      .join("\n");
    if (text === "") continue;
    return script.find((turn) => turn.question.test(text));
  }
  return undefined;
}

/** The guardrail's request to try again: a user turn, but not the owner speaking. */
const CORRECTION_PREFIX = "[Automatic check, not the owner]";

function isCorrection(message: Message): boolean {
  return blocks(message).some((block) => block.type === "text" && String(block.text).startsWith(CORRECTION_PREFIX));
}

function blocks(message: Message): readonly Block[] {
  return typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content;
}

/** The Messages API response for one reply, in the shape the SDK expects. */
function toMessage(model: string, next: Reply) {
  const content =
    next.kind === "text"
      ? [{ type: "text", text: next.text }]
      : [{ type: "tool_use", id: `toolu_${randomBytes(12).toString("hex")}`, name: next.name, input: next.input }];
  return {
    id: `msg_${randomBytes(12).toString("hex")}`,
    type: "message",
    role: "assistant",
    model,
    content,
    stop_reason: next.kind === "text" ? "end_turn" : "tool_use",
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 20 },
  };
}

/** What the real API would refuse about a request body, or null when it is fine. */
function requestProblem(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return "body must be a JSON object";
  const input = body as Record<string, unknown>;
  if (typeof input.model !== "string" || input.model === "") return "model: Field required";
  if (typeof input.max_tokens !== "number" || !Number.isInteger(input.max_tokens) || input.max_tokens < 1) {
    return "max_tokens: Field required";
  }
  if (!Array.isArray(input.messages) || input.messages.length === 0) return "messages: at least one message is required";
  for (const message of input.messages as unknown[]) {
    const { role, content } = (message ?? {}) as Record<string, unknown>;
    if (role !== "user" && role !== "assistant") return "messages: roles must be user or assistant";
    if (typeof content !== "string" && !Array.isArray(content)) return "messages: content must be text or blocks";
  }
  if ((input.messages as Message[])[0]?.role !== "user") return "messages: the first message must use the user role";
  return null;
}

function anthropicError(res: ServerResponse, status: number, type: string, message: string): void {
  sendJson(res, status, { type: "error", error: { type, message } });
}

export interface RunningFakeAnthropic extends RunningServer {
  readonly anthropic: FakeAnthropic;
}

/** Starts the fake on 127.0.0.1. @param port 0 picks a free one. */
export async function startFakeAnthropic(options: FakeAnthropicOptions, port = 0): Promise<RunningFakeAnthropic> {
  const anthropic = createFakeAnthropic(options);
  const server = await listen((req, res, url) => anthropic.handle(req, res, url), port);
  return { ...server, anthropic };
}
