# Changelog

All notable changes to `@zonyra-hubert/paystack-mcp`. Versions follow [semver](https://semver.org): tools and their result shapes are the public API, so removing or renaming either is a major change.

## 0.1.0 (unreleased)

First release.

- Seven read-only tools: `list_transactions`, `find_transaction`, `transaction_totals`, `list_customers`, `get_customer`, `get_balance`, `list_settlements`.
- Read-only by construction: the HTTP layer sends only `GET`s, and every tool is annotated `readOnlyHint`.
- Money as exact minor units plus quotable text; `mode` (`test` or `live`) on every result.
- Live keys refused unless `PAYSTACK_ALLOW_LIVE=true`; the key is never logged or returned.
- `paystack-mcp` CLI over stdio, with `--help` and `--version`.
- Example configs for Claude Desktop, Claude Code and a local checkout, and a runnable client example.
