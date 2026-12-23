/**
 * @akonta/eval-runner: answers eval questions with the real Akonta agent (prompt, tools, loop and
 * guardrail) over books loaded from a JSON file, so the Python eval suite can score the answers.
 */
export {
  InvalidBooksError,
  booksSchema,
  parseBooks,
  type Books,
  type BooksCustomer,
  type BooksInvoice,
  type BooksPayment,
  type BooksRevenue,
} from "./books.js";
