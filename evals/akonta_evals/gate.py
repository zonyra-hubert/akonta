"""Decides whether a run is good enough to merge on.

A live model never scores exactly the same twice, so CI cannot demand that every case passes
without failing pull requests at random. Instead a run must reach a minimum accuracy and stay
at or under a maximum hallucination rate. Without either limit the eval keeps its stricter
default: any failed case fails the run.
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass

from .report import Report


@dataclass(frozen=True)
class Gate:
    """Limits a run must meet. Each is a share from 0.0 to 1.0; None means no limit."""

    min_accuracy: float | None = None
    max_hallucination_rate: float | None = None

    @property
    def active(self) -> bool:
        return self.min_accuracy is not None or self.max_hallucination_rate is not None


def gate_failures(report: Report, gate: Gate) -> list[str]:
    """Every limit the run missed, in words; empty when it met them all.

    An inactive gate falls back to "every case must pass"."""
    if not gate.active:
        failed = len(report.failures)
        return [f"{failed} of {report.overall.total} case(s) failed"] if failed else []
    reasons: list[str] = []
    if gate.min_accuracy is not None and report.overall.accuracy < gate.min_accuracy:
        reasons.append(
            f"accuracy {_percent(report.overall.accuracy)} is below the minimum {_percent(gate.min_accuracy)}"
        )
    if gate.max_hallucination_rate is not None and report.hallucination_rate > gate.max_hallucination_rate:
        reasons.append(
            f"hallucination rate {_percent(report.hallucination_rate)} is above the maximum"
            f" {_percent(gate.max_hallucination_rate)} ({report.hallucinated} of {report.shown} shown answers)"
        )
    return reasons


def share(text: str) -> float:
    """argparse type for a limit: a share from 0 to 1 (`0.9`), or a percentage (`90%`)."""
    raw = text.strip()
    try:
        value = float(raw[:-1]) / 100 if raw.endswith("%") else float(raw)
    except ValueError:
        raise argparse.ArgumentTypeError(f"{text!r} is not a number like 0.9 or 90%") from None
    if not 0.0 <= value <= 1.0:
        raise argparse.ArgumentTypeError(f"{text!r} is outside 0 to 1 (0% to 100%)")
    return value


def _percent(value: float) -> str:
    return f"{value * 100:.1f}%"
