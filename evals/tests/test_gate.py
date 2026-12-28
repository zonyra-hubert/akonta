import argparse

import pytest

from akonta_evals.gate import Gate, gate_failures, share
from akonta_evals.report import build_report

from sample_run import CASES, RESULTS, VERDICTS

# One pass, one made-up amount (GHS 120.00), one timeout: 1/3 accuracy, 1 of 2 shown answers hallucinated.
REPORT = build_report(CASES, VERDICTS, RESULTS)
PASSING = build_report(CASES[:1], VERDICTS, RESULTS)


def test_without_limits_every_case_must_pass() -> None:
    assert not Gate().active
    assert gate_failures(REPORT, Gate()) == ["2 of 3 case(s) failed"]
    assert gate_failures(PASSING, Gate()) == []


def test_minimum_accuracy_is_inclusive() -> None:
    assert gate_failures(REPORT, Gate(min_accuracy=1 / 3)) == []
    assert gate_failures(REPORT, Gate(min_accuracy=0.5)) == ["accuracy 33.3% is below the minimum 50.0%"]


def test_maximum_hallucination_rate_is_inclusive() -> None:
    assert gate_failures(REPORT, Gate(max_hallucination_rate=0.5)) == []
    assert gate_failures(REPORT, Gate(max_hallucination_rate=0.0)) == [
        "hallucination rate 50.0% is above the maximum 0.0% (1 of 2 shown answers)"
    ]


def test_reports_every_limit_missed() -> None:
    assert len(gate_failures(REPORT, Gate(min_accuracy=0.9, max_hallucination_rate=0.0))) == 2


def test_limits_replace_the_every_case_rule() -> None:
    # Two cases failed, but the run met the only limit it was given.
    assert gate_failures(REPORT, Gate(max_hallucination_rate=0.5)) == []


def test_a_run_with_nothing_shown_has_no_hallucination_rate_to_exceed() -> None:
    withheld = build_report(CASES[2:], VERDICTS, RESULTS)
    assert withheld.shown == 0
    assert gate_failures(withheld, Gate(max_hallucination_rate=0.0)) == []
    assert gate_failures(withheld, Gate(min_accuracy=0.1)) == ["accuracy 0.0% is below the minimum 10.0%"]


@pytest.mark.parametrize(("text", "value"), [("0.9", 0.9), ("90%", 0.9), (" 0 ", 0.0), ("100%", 1.0), ("1", 1.0)])
def test_share_reads_fractions_and_percentages(text: str, value: float) -> None:
    assert share(text) == pytest.approx(value)


@pytest.mark.parametrize("text", ["", "ninety", "%", "1.5", "-0.1", "101%", "nan"])
def test_share_refuses_anything_outside_zero_to_one(text: str) -> None:
    with pytest.raises(argparse.ArgumentTypeError):
        share(text)
