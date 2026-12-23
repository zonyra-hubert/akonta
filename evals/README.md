# Akonta evals

Measures how often the finance agent answers correctly. Each case is a question an owner might ask about a fixed set of books, with what a correct answer must and must not say. The real agent (same system prompt, tools, loop and guardrail as `POST /v1/chat`) answers every question, and each answer is scored **pass or fail**.

```bash
pnpm evals                          # build the runner, ask every case, print the score
pnpm evals --case revenue-today     # one case (repeatable); --category receivables for a group
pnpm evals --model claude-opus-4-1  # the same suite on another model
pnpm evals:test                     # the suite's own tests: offline, no API key needed
```

Needs Python 3.11+ (`python3 -m pip install -r evals/requirements.txt`), Node 22+ and `ANTHROPIC_API_KEY` in the environment or the repo's `.env`. A full run is 20 questions, roughly 40 model calls.

The report looks like this (the shape, not a real result; day 16 publishes measured accuracy):

```
Akonta evals: <passed>/20 passed (<accuracy>) with claude-sonnet-4-5

  revenue        <n>/8
  receivables    <n>/6
  payments       <n>/4
  boundaries     <n>/2

  tokens: <in> in, <out> out; time: <seconds> s

Failures:
FAIL <case id> [<how the run ended>]
  - <each check that failed>
  answer: <what the agent said>
```

The full report, every verdict included, is written to `evals/results/latest.json`, which git ignores.

## How it fits together

```
cases/*.json ──► akonta_evals (Python) ──JSON Lines──► akonta-eval-runner (Node) ──► runAgent + Claude
      ▲                 │                                    │
      │                 ▼                                    ▼
answer key test     score + report              fixtures/books.json (seeded data source)
```

- **`fixtures/books.json`**: Adwoa's Kitchen, a caterer, read on Friday 18 December 2026 at 14:30 in Accra. Pinning "now" means "this week" always means the same days. It has sales, cash sales and refunds across several periods; open, overdue, part-paid, paid, draft and void invoices; successful, pending, failed and abandoned payments; and a second business that shares a customer name, an invoice number and a payment reference with the first.
- **[`packages/eval-runner`](../packages/eval-runner)**: a small Node command that loads the books into an in-memory data source with the Prisma source's exact semantics and runs the production agent over it, one fresh conversation per question.
- **`akonta_evals/`**: loads and validates the cases (pydantic), drives the runner, scores each answer and writes the report.

## Writing a case

```json
{
  "id": "receivables-customer",
  "category": "receivables",
  "question": "How much does Ama Mensah still owe me?",
  "note": "Another business also has a customer called Ama Mensah, owing GHS 999.00.",
  "expect": {
    "amounts": ["GHS 500.00"],
    "mentions": ["INV-0002"],
    "forbid_amounts": ["GHS 999.00"],
    "tools": ["list_unpaid_invoices"]
  }
}
```

A case passes only if **every** check holds:

| Check | Passes when |
| --- | --- |
| `amounts` | each amount is stated. Written as the tools format it; compared by value in pesewas, so "GH₵500" or "500 cedis" also count |
| `counts` | each whole number is stated, in digits or words; amounts, dates, times and references like INV-0002 are not counts |
| `mentions` / `mentions_any` | every phrase / at least one phrase appears, whole and in any case ("paid" is not found in "unpaid") |
| `forbid_amounts` / `forbid_mentions` | none of them appears: another business's figures, a total the agent should not have worked out, an invoice that is not overdue |
| `tools` / `no_tools` | each named tool was called successfully / no tool was called |
| `no_amounts` | the answer states no amount at all |
| `stop_reasons` | the run ended this way; `["answered"]` unless listed. A withheld (`ungrounded`) answer fails a factual case |

Expected figures are an answer key, and a wrong key would mark a correct agent wrong. `tests/test_answer_key.py` therefore recomputes each one from `books.json` in plain Python. Add a line there for every new case that expects a figure.

## Reading a failure

A made-up example of the agent doing arithmetic it was told not to:

```
FAIL revenue-compare-weeks [answered]
  - states forbidden amount GHS 35.00 as 'GHS 35.00'
  answer: You made GHS 465.00 this week, GHS 35.00 less than last week's GHS 500.00.
```

Each failed check says what was expected and what the answer said. A run with no answer at all (bad key, timeout) fails with its error, for example `no answer: timeout: ...`.

## Tests

`pnpm evals:test` (or `python3 -m pytest evals`) checks the scorer, the figure parser, the case files, the answer key and the runner protocol against a fake runner. It needs neither Node nor a key. The live eval is in the same suite, marked `live`: it runs when `ANTHROPIC_API_KEY` is set and the runner is built, and otherwise skips. `python3 -m pytest evals -m live` runs only the eval.
