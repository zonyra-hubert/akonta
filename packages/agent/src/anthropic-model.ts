import type Anthropic from "@anthropic-ai/sdk";
import { APIConnectionError, APIError, APIUserAbortError } from "@anthropic-ai/sdk";
import type { ModelClient, ModelRequest, ModelResponse } from "./model.js";

/**
 * Why a model call failed, in terms the API can act on:
 * - `RATE_LIMITED`: too many requests; try again shortly (429).
 * - `UNAVAILABLE`: Anthropic is overloaded or down, or could not be reached.
 * - `MISCONFIGURED`: our key or model name is wrong; an operator has to fix it.
 * - `REJECTED`: the request itself was refused, e.g. the conversation is too long.
 */
export type ModelErrorCode = "RATE_LIMITED" | "UNAVAILABLE" | "MISCONFIGURED" | "REJECTED";

export class ModelError extends Error {
  readonly name = "ModelError";

  constructor(
    readonly code: ModelErrorCode,
    message: string,
    /** The HTTP status from Anthropic, if there was a response. */
    readonly status?: number,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

export function isModelError(error: unknown): error is ModelError {
  return error instanceof ModelError;
}

/** The one SDK method the adapter uses, so tests can pass a fake. `Anthropic` satisfies it. */
export interface AnthropicMessages {
  create(
    params: Anthropic.MessageCreateParamsNonStreaming,
    options?: { signal?: AbortSignal | null },
  ): PromiseLike<Anthropic.Message>;
}

export interface AnthropicModelOptions {
  /** Usually `new Anthropic({ apiKey }).messages`. */
  readonly messages: AnthropicMessages;
  /** Model id, e.g. "claude-sonnet-4-5". */
  readonly model: string;
}

/**
 * A {@link ModelClient} backed by the Anthropic Messages API. Translates requests and responses
 * between the loop's types and the SDK's, and SDK errors into {@link ModelError}s.
 */
export function createAnthropicModel({ messages, model }: AnthropicModelOptions): ModelClient {
  return {
    async createMessage(request, { signal }) {
      let message: Anthropic.Message;
      try {
        message = await messages.create(toParams(model, request), { signal });
      } catch (error) {
        // The loop aborted the call: let the loop's reason (a timeout, the owner leaving) win.
        if (error instanceof APIUserAbortError && signal.aborted) throw signal.reason;
        throw toModelError(error);
      }
      return toResponse(message);
    },
  };
}

function toParams(model: string, request: ModelRequest): Anthropic.MessageCreateParamsNonStreaming {
  return {
    model,
    max_tokens: request.maxTokens,
    system: request.system,
    // The loop's block types are a structural subset of the SDK's params.
    messages: request.messages as Anthropic.MessageParam[],
    tools: request.tools as Anthropic.Tool[],
  };
}

function toResponse(message: Anthropic.Message): ModelResponse {
  return {
    content: message.content,
    stopReason: message.stop_reason,
    usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens },
  };
}

/** Maps an SDK failure to a {@link ModelError}; anything unrecognised is passed through. */
export function toModelError(error: unknown): unknown {
  if (error instanceof APIConnectionError) {
    return new ModelError("UNAVAILABLE", "Could not reach the Anthropic API", undefined, { cause: error });
  }
  if (!(error instanceof APIError) || error.status === undefined) return error;

  const { status } = error;
  const code: ModelErrorCode =
    status === 429
      ? "RATE_LIMITED"
      : status === 401 || status === 403 || status === 404
        ? "MISCONFIGURED"
        : status >= 500
          ? "UNAVAILABLE"
          : "REJECTED";
  return new ModelError(code, `Anthropic API returned ${status}: ${error.message}`, status, { cause: error });
}
