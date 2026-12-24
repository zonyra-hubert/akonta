"""Sums up a run: how many cases passed, overall and by category, how often a shown answer made
up an amount, and what the run cost."""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path

from .models import Answered, Case, Failed
from .scoring import Verdict, describe


@dataclass(frozen=True)
class Tally:
    passed: int
    total: int

    @property
    def accuracy(self) -> float:
        """Share of cases passed, 0.0 to 1.0; 0.0 for no cases."""
        return self.passed / self.total if self.total else 0.0


@dataclass(frozen=True)
class Report:
    overall: Tally
    by_category: dict[str, Tally]
    verdicts: tuple[Verdict, ...]
    #: Model tokens across every answered case.
    input_tokens: int
    output_tokens: int
    #: Sum of the time each case took in the runner, in milliseconds.
    duration_ms: int
    model: str | None = None
    created_at: str = ""

    @property
    def failures(self) -> tuple[Verdict, ...]:
        return tuple(verdict for verdict in self.verdicts if not verdict.passed)

    @property
    def shown(self) -> int:
        """Answers the owner would have read as written."""
        return sum(verdict.shown for verdict in self.verdicts)

    @property
    def hallucinated(self) -> int:
        """Shown answers that stated at least one amount nothing in the run supports."""
        return sum(bool(verdict.hallucinated) for verdict in self.verdicts)

    @property
    def hallucination_rate(self) -> float:
        """Share of shown answers with a made-up amount, 0.0 to 1.0; 0.0 when none was shown.

        Measured over shown answers, not all cases, so a run that withholds everything cannot
        look honest by saying nothing: that shows up as low accuracy instead."""
        return self.hallucinated / self.shown if self.shown else 0.0

    @property
    def withheld(self) -> int:
        """Answers the agent's own guardrail held back (`ungrounded`): caught, not shown."""
        return sum(verdict.outcome == "ungrounded" for verdict in self.verdicts)


def build_report(
    cases: Sequence[Case],
    verdicts: Mapping[str, Verdict],
    results: Mapping[str, Answered | Failed],
    model: str | None = None,
) -> Report:
    """Tallies verdicts in case order. Every case must have a verdict and a result."""
    ordered = tuple(verdicts[case.id] for case in cases)
    categories: dict[str, list[bool]] = {}
    for case, verdict in zip(cases, ordered):
        categories.setdefault(case.category, []).append(verdict.passed)
    answered = [result for result in results.values() if isinstance(result, Answered)]
    return Report(
        overall=Tally(sum(verdict.passed for verdict in ordered), len(ordered)),
        by_category={name: Tally(sum(passes), len(passes)) for name, passes in categories.items()},
        verdicts=ordered,
        input_tokens=sum(result.usage.input_tokens for result in answered),
        output_tokens=sum(result.usage.output_tokens for result in answered),
        duration_ms=sum(result.duration_ms for result in results.values()),
        model=model,
        created_at=datetime.now(timezone.utc).isoformat(timespec="seconds"),
    )


def format_report(report: Report) -> str:
    """A plain-text summary: the score, a line per category, then every failure in full."""
    overall = report.overall
    lines = [
        f"Akonta evals: {overall.passed}/{overall.total} passed ({overall.accuracy:.0%})"
        + (f" with {report.model}" if report.model else ""),
        "",
    ]
    width = max((len(name) for name in report.by_category), default=0)
    for name, tally in report.by_category.items():
        lines.append(f"  {name:<{width}}  {tally.passed:>3}/{tally.total:<3} {tally.accuracy:>5.0%}")
    lines += [
        "",
        f"  hallucinations: {report.hallucinated} of {report.shown} shown answers ({report.hallucination_rate:.0%});"
        f" withheld by the guardrail: {report.withheld}",
        f"  tokens: {report.input_tokens:,} in, {report.output_tokens:,} out; time: {report.duration_ms / 1000:.1f} s",
    ]
    if report.failures:
        lines += ["", "Failures:"]
        lines += [describe(verdict) for verdict in report.failures]
    return "\n".join(lines)


def write_report_json(report: Report, path: Path) -> None:
    """Writes the whole report, every verdict included, as JSON for later comparison."""
    payload = {
        "created_at": report.created_at,
        "model": report.model,
        "passed": report.overall.passed,
        "total": report.overall.total,
        "accuracy": round(report.overall.accuracy, 4),
        "by_category": {
            name: {"passed": tally.passed, "total": tally.total, "accuracy": round(tally.accuracy, 4)}
            for name, tally in report.by_category.items()
        },
        "shown": report.shown,
        "hallucinated": report.hallucinated,
        "hallucination_rate": round(report.hallucination_rate, 4),
        "withheld": report.withheld,
        "input_tokens": report.input_tokens,
        "output_tokens": report.output_tokens,
        "duration_ms": report.duration_ms,
        "verdicts": [asdict(verdict) for verdict in report.verdicts],
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
