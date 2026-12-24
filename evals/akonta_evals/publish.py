"""python -m akonta_evals.publish: writes the latest measured results into the repo README.

Reads the JSON report a full `pnpm evals` run leaves in evals/results/latest.json and replaces
the block between the README's results markers with a table of accuracy, hallucination rate and
the score by category. Only a run of the whole suite can be published, so a quick `--case` run
never ends up in the README as if it were the score.

Exit codes: 0 when the README was updated, 2 when it could not be.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from .cases import EVALS_DIR, load_cases

START = "<!-- evals:results:start -->"
END = "<!-- evals:results:end -->"
DEFAULT_REPORT = EVALS_DIR / "results" / "latest.json"
DEFAULT_README = EVALS_DIR.parent / "README.md"

#: Fields the published table needs from a report, as write_report_json writes them.
_REQUIRED = ("created_at", "passed", "total", "accuracy", "by_category", "shown", "hallucinated",
             "hallucination_rate", "withheld")


class PublishError(ValueError):
    """The results cannot be published as they are."""


def render_results(report: Mapping[str, Any]) -> str:
    """The README block for one report: a headline table, then the score by category."""
    missing = [field for field in _REQUIRED if field not in report]
    if missing:
        raise PublishError(f"the report has no {', '.join(missing)}; rerun `pnpm evals`")
    model = report.get("model") or "the default model"
    lines = [
        f"Measured with `{model}` on {str(report['created_at'])[:10]} over {report['total']} questions"
        " (`pnpm evals`).",
        "",
        "| Metric | Result |",
        "| --- | --- |",
        f"| Accuracy (cases passed) | **{_percent(report['accuracy'])}** ({report['passed']}/{report['total']}) |",
        f"| Hallucination rate (shown answers with a made-up amount) | **{_percent(report['hallucination_rate'])}**"
        f" ({report['hallucinated']}/{report['shown']}) |",
        f"| Answers withheld by the guardrail | {report['withheld']} |",
        "",
        "| Category | Passed |",
        "| --- | --- |",
    ]
    for name, tally in report["by_category"].items():
        lines.append(f"| {name} | {tally['passed']}/{tally['total']} ({_percent(tally['accuracy'])}) |")
    return "\n".join(lines)


def replace_results(readme: str, block: str) -> str:
    """The README with everything between the results markers replaced by `block`."""
    start, end = readme.find(START), readme.find(END)
    if start == -1 or end == -1 or end < start or readme.count(START) != 1 or readme.count(END) != 1:
        raise PublishError(f"the README needs exactly one {START} ... {END} block")
    return f"{readme[:start + len(START)]}\n{block}\n{readme[end:]}"


def check_complete(report: Mapping[str, Any], suite_size: int) -> None:
    """Refuses a report that did not cover the whole suite."""
    if report.get("total") != suite_size:
        raise PublishError(
            f"the report covers {report.get('total')} of {suite_size} cases; run the full suite with `pnpm evals` first"
        )


def _percent(share: float) -> str:
    return f"{share * 100:.1f}%"


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m akonta_evals.publish", description=__doc__.splitlines()[0])
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT, help="JSON report to publish")
    parser.add_argument("--readme", type=Path, default=DEFAULT_README, help="README to update")
    args = parser.parse_args(argv)
    try:
        if not args.report.exists():
            raise PublishError(f"{args.report} does not exist; run `pnpm evals` first")
        report = json.loads(args.report.read_text(encoding="utf-8"))
        check_complete(report, len(load_cases()))
        readme = args.readme.read_text(encoding="utf-8")
        args.readme.write_text(replace_results(readme, render_results(report)), encoding="utf-8")
    except (PublishError, json.JSONDecodeError) as error:
        print(f"Cannot publish the results: {error}", file=sys.stderr)
        return 2
    print(f"Updated {args.readme.name} with {_percent(report['accuracy'])} accuracy and a "
          f"{_percent(report['hallucination_rate'])} hallucination rate.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
