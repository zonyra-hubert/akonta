"""python -m akonta_evals.summary: prints a run's JSON report as Markdown, for a CI job summary.

    python -m akonta_evals.summary >> "$GITHUB_STEP_SUMMARY"

The score and category tables are the ones `pnpm evals:publish` puts in the README, so a pull
request shows its result in the same shape as the published one. Every failed case follows,
folded, with what failed and the answer the owner would have read.

Exit codes: 0 when the summary was printed, 2 when the report could not be read.
"""

from __future__ import annotations

import argparse
import html
import json
import sys
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from .publish import DEFAULT_REPORT, PublishError, render_results

#: Longer answers are cut here, so one rambling answer cannot swamp the page.
MAX_ANSWER_CHARS = 600


def render_summary(report: Mapping[str, Any]) -> str:
    """The whole summary: a headline, the score tables, then each failed case."""
    headline = (
        f"## Akonta evals: {report.get('passed')}/{report.get('total')} passed"
        + (f" with `{report['model']}`" if report.get("model") else "")
    )
    lines = [headline, "", render_results(report)]
    failures = [verdict for verdict in report.get("verdicts", []) if not verdict.get("passed")]
    if failures:
        lines += ["", f"### Failed cases ({len(failures)})", ""]
        lines += [render_failure(verdict) for verdict in failures]
    return "\n".join(lines) + "\n"


def render_failure(verdict: Mapping[str, Any]) -> str:
    """One failed case as a folded block. The answer is model text, so it is escaped as HTML."""
    title = f"<code>{_escape(verdict.get('case_id', '?'))}</code> ({_escape(verdict.get('outcome', '?'))})"
    reasons = "".join(f"<li>{_escape(reason)}</li>" for reason in verdict.get("failures", []))
    answer = str(verdict.get("answer") or "")
    if len(answer) > MAX_ANSWER_CHARS:
        answer = answer[:MAX_ANSWER_CHARS].rstrip() + " …"
    body = f"<ul>{reasons}</ul>" if reasons else ""
    if answer:
        body += f"<blockquote>{_escape(answer)}</blockquote>"
    return f"<details><summary>{title}</summary>{body}</details>"


def _escape(value: object) -> str:
    # Newlines would end the HTML block early in GitHub's Markdown, so they become <br>.
    return html.escape(str(value)).replace("\n", "<br>")


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m akonta_evals.summary", description=__doc__.splitlines()[0])
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT, help="JSON report to summarise")
    args = parser.parse_args(argv)
    try:
        if not args.report.exists():
            raise PublishError(f"{args.report} does not exist; the eval did not get as far as writing it")
        report = json.loads(args.report.read_text(encoding="utf-8"))
        if not isinstance(report, dict):
            raise PublishError(f"{args.report} is not a report: expected a JSON object")
        print(render_summary(report), end="")
    except (PublishError, json.JSONDecodeError) as error:
        print(f"Cannot summarise the run: {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
