import { AgentAbortedError, AgentTimeoutError, isModelError, type ModelErrorCode } from "@akonta/agent";
import { Router, type ErrorRequestHandler, type Response } from "express";
import { businessAuth } from "../auth/authenticate.js";
import { chatRequestSchema, type AnswerQuestion } from "../chat/answer-question.js";
import type { ChatStreamEvent } from "../chat/chat-events.js";
import { HttpError, parseOrThrow } from "../http/errors.js";
import { startNdjson } from "../http/ndjson.js";
import type { Logger } from "../observability/logger.js";
import { reportRequestError, requestLogger } from "../observability/request-context.js";

/**
 * `/v1/chat`.
 *
 * - `POST / { messages: [{ role, content }] }` answers the owner's last message about their own
 *   business and returns `200 { answer, stopReason, toolCalls, steps, usage }`.
 * - `POST /stream` takes the same body and streams {@link ChatStreamEvent}s as NDJSON while the
 *   agent works: a line per tool call as it starts and as it finishes, then one `answer` or
 *   `error` line. Problems found before the stream starts (no chat, bad token, invalid body) are
 *   ordinary JSON error responses; failures after it starts arrive as the `error` event.
 *
 * Errors: 503 `CHAT_UNAVAILABLE` when chat is not configured or Anthropic is down, 429
 * `CHAT_RATE_LIMITED`, 504 `CHAT_TIMEOUT` when the answer took too long, 502 `CHAT_FAILED` when
 * Anthropic refused our request. If the client disconnects first, the run is cancelled and
 * nothing more is sent.
 *
 * @param answerQuestion null when ANTHROPIC_API_KEY is not set.
 */
export function createChatRouter(answerQuestion: AnswerQuestion | null): Router {
  const router = Router();

  router.post("/", async (req, res) => {
    const ask = requireChat(answerQuestion);
    const { businessId } = businessAuth(res);
    const input = parseOrThrow(chatRequestSchema, req.body);
    const controller = cancelOnClose(res);

    res.json(await ask(businessId, input, { signal: controller.signal }));
  });

  router.post("/stream", async (req, res) => {
    const ask = requireChat(answerQuestion);
    const { businessId } = businessAuth(res);
    const input = parseOrThrow(chatRequestSchema, req.body);
    const controller = cancelOnClose(res);

    const stream = startNdjson<ChatStreamEvent>(res);
    try {
      const answer = await ask(businessId, input, {
        signal: controller.signal,
        onProgress: (event) => stream.write(event),
      });
      stream.write({ type: "answer", ...answer });
    } catch (error) {
      const failure = toChatHttpError(error, requestLogger(res));
      // Streamed failures never reach the app's error handler, so surprises are reported here.
      if (failure === INTERNAL_ERROR) reportRequestError(res, error);
      // A cancelled run has no one left to tell.
      if (failure) stream.write({ type: "error", error: { code: failure.code, message: failure.message } });
    } finally {
      stream.end();
    }
  });

  router.use(chatErrorMapper);
  return router;
}

function requireChat(answerQuestion: AnswerQuestion | null): AnswerQuestion {
  if (!answerQuestion) {
    throw new HttpError(503, "CHAT_UNAVAILABLE", "Chat is not set up on this server yet.");
  }
  return answerQuestion;
}

/** Stops paying for model calls nobody will read: closing the chat cancels the run. */
function cancelOnClose(res: Response): AbortController {
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) controller.abort();
  });
  return controller;
}

const MODEL_ERRORS: Readonly<Record<ModelErrorCode, HttpError>> = {
  RATE_LIMITED: new HttpError(429, "CHAT_RATE_LIMITED", "Too many questions at once. Try again in a moment."),
  UNAVAILABLE: new HttpError(503, "CHAT_UNAVAILABLE", "The assistant is unavailable right now. Try again shortly."),
  // Our key or model is wrong: the owner can only wait while an operator fixes it.
  MISCONFIGURED: new HttpError(503, "CHAT_UNAVAILABLE", "The assistant is unavailable right now. Try again shortly."),
  REJECTED: new HttpError(502, "CHAT_FAILED", "The assistant could not answer that. Try rephrasing your question."),
};

const INTERNAL_ERROR = new HttpError(500, "INTERNAL_ERROR", "Something went wrong on our side.");

/**
 * What the owner is told about a failed run, or null when the client left and the run was
 * cancelled for it. Logs what an operator needs to see. Shared by both endpoints so a streamed
 * failure reads exactly like a non-streamed one.
 */
function toChatHttpError(error: unknown, log: Logger): HttpError | null {
  if (error instanceof AgentAbortedError) return null;
  if (error instanceof AgentTimeoutError) {
    return new HttpError(504, "CHAT_TIMEOUT", "That took too long to work out. Try a simpler question.");
  }
  if (isModelError(error)) {
    // Not the owner's doing and not transient: an operator needs to see these.
    if (error.code === "MISCONFIGURED" || error.code === "REJECTED") {
      log.error({ err: error, code: error.code }, "Anthropic refused the chat request");
    }
    return MODEL_ERRORS[error.code];
  }
  if (error instanceof HttpError) return error;
  log.error({ err: error }, "Chat run failed");
  return INTERNAL_ERROR;
}

/** True for the errors a run can end with; anything else belongs to the app's error handler. */
function isRunFailure(error: unknown): boolean {
  return error instanceof AgentAbortedError || error instanceof AgentTimeoutError || isModelError(error);
}

const chatErrorMapper: ErrorRequestHandler = (error, _req, res, next) => {
  // Validation, auth, malformed bodies and surprises keep their usual handling.
  if (!isRunFailure(error)) {
    next(error);
    return;
  }
  const failure = toChatHttpError(error, requestLogger(res));
  if (!failure) {
    if (!res.headersSent) res.end();
    return;
  }
  next(failure);
};
