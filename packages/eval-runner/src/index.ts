/**
 * @akonta/eval-runner: answers eval questions with the real Akonta agent (prompt, tools, loop and
 * guardrail) over books loaded from a JSON file, so the Python eval suite can score the answers.
 */
export {
  InvalidBooksError,
  booksSchema,
  loadBooks,
  parseBooks,
  type Books,
  type BooksCustomer,
  type BooksInvoice,
  type BooksPayment,
  type BooksRevenue,
} from "./books.js";
export { SeededAgentDataSource } from "./seeded-data-source.js";
export {
  MAX_QUESTION_LENGTH,
  evalRequestSchema,
  formatResultLine,
  parseRequestLine,
  type EvalErrorCode,
  type EvalRequest,
  type EvalResult,
  type EvalToolCall,
  type ParsedLine,
} from "./protocol.js";
export { createQuestionRunner, type QuestionRunner, type QuestionRunnerOptions } from "./run-question.js";
export { RunnerConfigError, USAGE, loadRunnerConfig, type RunnerConfig } from "./config.js";
export { processLines } from "./process-lines.js";
