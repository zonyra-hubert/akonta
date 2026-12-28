"""python -m akonta_evals: asks the real agent every case, scores each pass or fail and prints the
report. Run it from evals/ (or `pnpm evals` from the repo root, which builds the runner first).

Exit codes: 0 when the run passed, 1 when it did not, 2 when the eval could not run. A run passes
when every case passes, or, given --min-accuracy or --max-hallucination-rate (as CI does), when
it meets those limits.
"""

from __future__ import annotations

import argparse
import os
import sys
from collections.abc import Sequence
from pathlib import Path

from .cases import CASES_DIR, EVALS_DIR, InvalidCasesError, load_cases
from .gate import Gate, gate_failures, share
from .report import build_report, format_report, write_report_json
from .runner import RunnerError, run_cases, runner_environment, runner_missing_reason
from .scoring import score

DEFAULT_REPORT = EVALS_DIR / "results" / "latest.json"


def parse_args(argv: Sequence[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="python -m akonta_evals", description=__doc__.splitlines()[0])
    parser.add_argument("--model", help="Claude model to evaluate (default: ANTHROPIC_MODEL, else the API's default)")
    parser.add_argument("--case", action="append", default=[], metavar="ID", help="only this case; repeatable")
    parser.add_argument("--category", action="append", default=[], help="only this category; repeatable")
    parser.add_argument("--cases-dir", type=Path, default=CASES_DIR, help=argparse.SUPPRESS)
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT, help="where to write the JSON report")
    parser.add_argument(
        "--min-accuracy", type=share, metavar="SHARE",
        help="pass the run at this accuracy or above (0.9 or 90%%) instead of requiring every case",
    )
    parser.add_argument(
        "--max-hallucination-rate", type=share, metavar="SHARE",
        help="fail the run if more than this share of shown answers make up an amount (0 or 0%%)",
    )
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None, command: Sequence[str] | None = None) -> int:
    args = parse_args(argv)
    gate = Gate(min_accuracy=args.min_accuracy, max_hallucination_rate=args.max_hallucination_rate)
    try:
        cases = load_cases(args.cases_dir)
    except (InvalidCasesError, ValueError) as error:
        print(f"Cannot load the cases: {error}", file=sys.stderr)
        return 2

    selected = [
        case for case in cases
        if (not args.case or case.id in args.case) and (not args.category or case.category in args.category)
    ]
    unknown = sorted(set(args.case) - {case.id for case in cases})
    if unknown or not selected:
        print(f"No cases selected{f'; unknown ids: {unknown}' if unknown else ''}", file=sys.stderr)
        return 2

    missing = runner_missing_reason(command)
    if missing:
        print(f"Cannot run the evals: {missing}", file=sys.stderr)
        return 2
    env = runner_environment()
    if args.model:
        env["ANTHROPIC_MODEL"] = args.model
    if command is None and not env.get("ANTHROPIC_API_KEY"):
        print("Cannot run the evals: set ANTHROPIC_API_KEY in the environment or .env", file=sys.stderr)
        return 2

    print(f"Asking the agent {len(selected)} question(s)...", file=sys.stderr, flush=True)
    try:
        results = run_cases(selected, command=command, env=env)
    except RunnerError as error:
        print(f"The eval runner failed: {error}", file=sys.stderr)
        return 2

    verdicts = {case.id: score(case, results[case.id]) for case in selected}
    report = build_report(selected, verdicts, results, model=env.get("ANTHROPIC_MODEL") or None)
    write_report_json(report, args.report)
    print(format_report(report))
    print(f"\nFull report: {os.path.relpath(args.report)}")
    reasons = gate_failures(report, gate)
    if reasons:
        print(f"The run did not pass: {'; '.join(reasons)}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
