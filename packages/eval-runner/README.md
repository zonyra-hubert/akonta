# @akonta/eval-runner

Answers eval questions with the production Akonta agent over books loaded from a JSON file, for the [Python eval suite](../../evals). You rarely run it by hand: `pnpm evals` builds it and drives it.

```bash
pnpm --filter @akonta/eval-runner build
echo '{"id":"revenue-today","question":"How much did I make today?"}' \
  | ANTHROPIC_API_KEY=sk-ant-... node packages/eval-runner/dist/cli.js --books evals/fixtures/books.json
```

## What is real and what is seeded

Real: the system prompt (`buildSystemPrompt`), the read-only toolbox, `runAgent` with its limits and guardrail, and the Anthropic adapter. Configuration matches the API's chat agent: `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` (default `claude-sonnet-4-5`), `AGENT_MAX_STEPS` (6) and `AGENT_TIMEOUT_MS` (45000).

Seeded: the data. `SeededAgentDataSource` implements `AgentDataSource` over the books with the Prisma source's semantics (half-open ranges, unpaid means open and still owed, soonest due first, totals over every match), and "now" is pinned to the books' `now`. Each question is a fresh one-turn conversation.

## Protocol

JSON Lines on stdin and stdout, one result per request, in order. Logs go to stderr.

```jsonc
// in
{ "id": "revenue-today", "question": "How much did I make today?" }
// out: the agent ran
{ "id": "revenue-today", "ok": true, "answer": "You made GHS 115.00 today.", "stopReason": "answered",
  "steps": 2, "corrections": 0, "unsupportedFigures": [],
  "toolCalls": [{ "name": "get_revenue", "input": { "period": "today" }, "ok": true, "output": { "...": "..." } }],
  "usage": { "inputTokens": 1830, "outputTokens": 64 }, "durationMs": 2310 }
// out: no answer (invalid_request, model_error, timeout or internal)
{ "id": "revenue-today", "ok": false, "error": { "code": "timeout", "message": "..." }, "durationMs": 45001 }
```

A broken line gets an `invalid_request` result (with `id: null` if none could be read) and the run carries on. The command exits `2` for bad flags, environment or books, and `0` once every line has a result.

## Books

`booksSchema` validates the file: integer pesewas, ISO timestamps, calendar due dates, no unknown fields, unique keys, and references (customers, invoice numbers) that resolve within their own business. Records may belong to other businesses, so cases can check that nothing leaks across tenants.
