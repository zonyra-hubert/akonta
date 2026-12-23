"""Shared fixtures. The live suite asks the real agent every question once per session, then the
terminal summary prints the score and writes evals/results/latest.json."""

from __future__ import annotations

import pytest

from akonta_evals.cases import EVALS_DIR, load_cases
from akonta_evals.models import Answered, Failed
from akonta_evals.report import build_report, format_report, write_report_json
from akonta_evals.runner import run_cases, runner_environment, runner_missing_reason
from akonta_evals.scoring import Verdict

REPORT_PATH = EVALS_DIR / "results" / "latest.json"

_RESULTS = pytest.StashKey[dict[str, Answered | Failed]]()
_VERDICTS = pytest.StashKey[dict[str, Verdict]]()


def live_skip_reason() -> str | None:
    """Why the live suite cannot run here, or None if it can."""
    missing = runner_missing_reason()
    if missing:
        return missing
    if not runner_environment().get("ANTHROPIC_API_KEY"):
        return "ANTHROPIC_API_KEY is not set (in the environment or .env)"
    return None


@pytest.fixture(scope="session")
def live_results(request: pytest.FixtureRequest) -> dict[str, Answered | Failed]:
    """Every case's result from one run of the real agent; skips the live tests if it cannot run."""
    reason = live_skip_reason()
    if reason:
        pytest.skip(f"live evals skipped: {reason}")
    results = run_cases(load_cases())
    request.config.stash[_RESULTS] = results
    request.config.stash[_VERDICTS] = {}
    return results


@pytest.fixture
def record_verdict(request: pytest.FixtureRequest):
    """Keeps each verdict for the end-of-run report."""

    def record(verdict: Verdict) -> None:
        request.config.stash[_VERDICTS][verdict.case_id] = verdict

    return record


def pytest_terminal_summary(terminalreporter: pytest.TerminalReporter, config: pytest.Config) -> None:
    results = config.stash.get(_RESULTS, None)
    verdicts = config.stash.get(_VERDICTS, None)
    if not results or not verdicts:
        return
    cases = [case for case in load_cases() if case.id in verdicts]
    report = build_report(cases, verdicts, results, model=runner_environment().get("ANTHROPIC_MODEL") or None)
    write_report_json(report, REPORT_PATH)
    terminalreporter.section("Akonta evals")
    terminalreporter.write_line(format_report(report))
    terminalreporter.write_line(f"\nFull report: {REPORT_PATH.relative_to(EVALS_DIR.parent)}")
