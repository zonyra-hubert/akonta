import { AgentAbortedError, AgentTimeoutError, isModelError, type ModelErrorCode } from "@akonta/agent";
import { Router, type ErrorRequestHandler } from "express";
import { businessAuth } from "../auth/authenticate.js";
import { chatRequestSchema, type AnswerQuestion } from "../chat/answer-question.js";
import { HttpError, parseOrThrow } from "../http/errors.js";

/**
 * `/v1/chat`.
 *
 * - `POST / { messages: [{ role, content }] }` answers the owner's last message about their own
 *   business and returns `200 { answer, stopReason, toolCalls, steps, usage }`.
 *
 * Errors: 503 `CHAT_UNAVAILABLE` when chat is not configured or Anthropic is down, 429
 * `CHAT_RATE_LIMITED`, 504 `CHAT_TIMEOUT` when the answer took too long, 502 `CHAT_FAILED` when
 * Anthropic refused our request. If the client disconnects first, the run is cancelled and
 * nothing is sent.
 *
 * @param answerQuestion null when ANTHROPIC_API_KEY is not set.
 */
export function createChatRouter(answerQuestion: AnswerQuestion | null): Router {
  const router = Router();

  router.post("/", async (req, res) => {
    if (!answerQuestion) {
      throw new HttpError(503, "CHAT_UNAVAILABLE", "Chat is not set up on this server yet.");
    }
    const { businessId } = businessAuth(res);
    const input = parseOrThrow(chatRequestSchema, req.body);

    // Stop paying for model calls nobody will read: closing the chat cancels the run.
    const controller = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) controller.abort();
    });

    res.json(await answerQuestion(businessId, input, { signal: controller.signal }));
  });

  router.use(chatErrorMapper);
  return router;
}

const MODEL_ERRORS: Readonly<Record<ModelErrorCode, HttpError>> = {
  RATE_LIMITED: new HttpError(429, "CHAT_RATE_LIMITED", "Too many questions at once. Try again in a moment."),
  UNAVAILABLE: new HttpError(503, "CHAT_UNAVAILABLE", "The assistant is unavailable right now. Try again shortly."),
  // Our key or model is wrong: the owner can only wait while an operator fixes it.
  MISCONFIGURED: new HttpError(503, "CHAT_UNAVAILABLE", "The assistant is unavailable right now. Try again shortly."),
  REJECTED: new HttpError(502, "CHAT_FAILED", "The assistant could not answer that. Try rephrasing your question."),
};

const chatErrorMapper: ErrorRequestHandler = (error, _req, res, next) => {
  // The client left and the run was cancelled for it: there is no one to answer.
  if (error instanceof AgentAbortedError) {
    if (!res.headersSent) res.end();
    return;
  }
  if (error instanceof AgentTimeoutError) {
    next(new HttpError(504, "CHAT_TIMEOUT", "That took too long to work out. Try a simpler question."));
    return;
  }
  if (isModelError(error)) {
    // Not the owner's doing and not transient: an operator needs to see these.
    if (error.code === "MISCONFIGURED" || error.code === "REJECTED") console.error(error);
    next(MODEL_ERRORS[error.code]);
    return;
  }
  next(error);
};
