"""Scores one answer against one case: pass only if every check the case lists holds.

Scoring is deliberately mechanical. Each failure says exactly which check failed and what the
answer said instead, so a red case can be judged without rerunning it.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from .figures import Amount, find_amounts, find_counts, parse_amount
from .hallucinations import is_shown, ungrounded_amounts
from .models import Answered, Case, Failed

_QUOTES = str.maketrans({"\u2018": "'", "\u2019": "'", "\u201c": '"', "\u201d": '"'})


@dataclass(frozen=True)
class Verdict:
    """How one case went."""

    case_id: str
    passed: bool
    #: Every check that failed, in plain words. Empty when the case passed.
    failures: tuple[str, ...]
    #: What the owner would have read; empty when the run produced nothing.
    answer: str
    #: How the run ended, or the error code when it never produced an answer.
    outcome: str
    #: True if the owner would have read the answer as written (the run ended `answered`).
    shown: bool = False
    #: Amounts the shown answer states that no tool result or the question supports, as written.
    #: Any of them makes the case fail, whatever else it checks.
    hallucinated: tuple[str, ...] = ()


def normalise(text: str) -> str:
    """Folds case, curly quotes and runs of whitespace, so phrasing differences do not matter."""
    return " ".join(text.translate(_QUOTES).casefold().split())


def mentions(answer: str, phrase: str) -> bool:
    """True if the phrase appears as a whole: "INV-0002" is not found in "INV-00021", and "paid" is
    not found in "unpaid"."""
    pattern = r"(?<![a-z0-9])" + re.escape(normalise(phrase)) + r"(?![a-z0-9])"
    return re.search(pattern, normalise(answer)) is not None


def score(case: Case, result: Answered | Failed) -> Verdict:
    """Checks a result against everything the case expects."""
    if isinstance(result, Failed):
        failure = f"no answer: {result.error.code}: {result.error.message}"
        return Verdict(case.id, False, (failure,), "", result.error.code)

    made_up = ungrounded_amounts(case.question, result)
    failures = [
        *_check_outcome(case, result),
        *_check_answer(case, result.answer),
        *_check_tools(case, result),
        *_check_grounded(case, made_up),
    ]
    return Verdict(
        case.id,
        not failures,
        tuple(failures),
        result.answer,
        result.stop_reason,
        shown=is_shown(result),
        hallucinated=tuple(amount.text for amount in made_up),
    )


def _check_grounded(case: Case, made_up: tuple[Amount, ...]) -> list[str]:
    """A made-up amount fails any case. One the case already forbids is reported once, there."""
    forbidden = {parse_amount(amount) for amount in case.expect.forbid_amounts}
    return [
        f"states {amount.text}, which no tool returned and the question does not mention"
        for amount in made_up
        if amount.pesewas not in forbidden
    ]


def _check_outcome(case: Case, result: Answered) -> list[str]:
    allowed = case.expect.stop_reasons
    if result.stop_reason in allowed:
        return []
    detail = f" (unsupported figures: {', '.join(result.unsupported_figures)})" if result.unsupported_figures else ""
    return [f"run ended {result.stop_reason}, expected {' or '.join(allowed)}{detail}"]


def _check_answer(case: Case, answer: str) -> list[str]:
    expect = case.expect
    failures: list[str] = []
    stated = find_amounts(answer)
    stated_values = {amount.pesewas for amount in stated}
    stated_text = ", ".join(amount.text for amount in stated) or "none"

    for expected in expect.amounts:
        if parse_amount(expected) not in stated_values:
            failures.append(f"missing amount {expected} (stated: {stated_text})")
    for forbidden in expect.forbid_amounts:
        written = [amount.text for amount in stated if amount.pesewas == parse_amount(forbidden)]
        if written:
            failures.append(f"states forbidden amount {forbidden} as {written[0]!r}")
    if expect.no_amounts and stated:
        failures.append(f"states amounts when it should state none: {stated_text}")

    counts = find_counts(answer)
    for count in expect.counts:
        if count not in counts:
            failures.append(f"missing count {count} (stated: {', '.join(map(str, sorted(counts))) or 'none'})")

    for phrase in expect.mentions:
        if not mentions(answer, phrase):
            failures.append(f"does not mention {phrase!r}")
    if expect.mentions_any and not any(mentions(answer, phrase) for phrase in expect.mentions_any):
        failures.append(f"mentions none of {', '.join(repr(p) for p in expect.mentions_any)}")
    for phrase in expect.forbid_mentions:
        if mentions(answer, phrase):
            failures.append(f"mentions {phrase!r}, which it should not")
    return failures


def _check_tools(case: Case, result: Answered) -> list[str]:
    expect = case.expect
    called = [call.name for call in result.tool_calls]
    succeeded = {call.name for call in result.tool_calls if call.ok}
    failures = [
        f"never called {tool} successfully (called: {', '.join(called) or 'nothing'})"
        for tool in expect.tools
        if tool not in succeeded
    ]
    if expect.no_tools and called:
        failures.append(f"called tools when it should not have: {', '.join(called)}")
    return failures


def describe(verdict: Verdict) -> str:
    """One case's verdict as text, for test failures and the report."""
    status = "PASS" if verdict.passed else "FAIL"
    lines = [f"{status} {verdict.case_id} [{verdict.outcome}]"]
    lines += [f"  - {failure}" for failure in verdict.failures]
    if verdict.answer and not verdict.passed:
        lines.append(f"  answer: {verdict.answer}")
    return "\n".join(lines)

