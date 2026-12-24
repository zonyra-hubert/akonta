"""Finds amounts an answer states that nothing in its run supports: the suite's own measure of
hallucination, worked out independently of the agent's guardrail.

An amount is grounded when it is the value of a money field in a tool result of the same run, or
when the owner wrote it in the question ("I made GHS 600 today, right?" may be answered "No, you
made GHS 115.00, not GHS 600.00"). Anything else the owner would read is made up: a total the
model added itself, a figure from another business, a remembered or invented number.

Only answers the owner would actually see count. The chat shows an answer only when the run ended
`answered`; every other ending is replaced by a fixed message, so it cannot mislead anyone.
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

from .figures import Amount, find_amounts
from .models import Answered, Failed

#: The only ending whose text reaches the owner (see apps/api/src/chat/answer-question.ts).
SHOWN_STOP_REASON = "answered"


def is_shown(result: Answered | Failed) -> bool:
    """True if the owner would read this run's answer as written."""
    return isinstance(result, Answered) and result.stop_reason == SHOWN_STOP_REASON


def tool_amounts(result: Answered) -> frozenset[int]:
    """Every amount, in pesewas, that a successful tool call in the run returned."""
    return frozenset(
        pesewas for call in result.tool_calls if call.ok for pesewas in _money_values(call.output)
    )


def ungrounded_amounts(question: str, result: Answered | Failed) -> tuple[Amount, ...]:
    """Amounts in a shown answer that are neither in the run's tool results nor in the question,
    in the order the answer states them. Empty for answers the owner would never see."""
    if not isinstance(result, Answered) or not is_shown(result):
        return ()
    grounded = tool_amounts(result) | {amount.pesewas for amount in find_amounts(question)}
    return tuple(amount for amount in find_amounts(result.answer) if amount.pesewas not in grounded)


def _money_values(value: Any) -> Iterator[int]:
    """Walks a tool output for money fields: objects with integer `pesewas` and text `formatted`,
    the shape every agent tool uses for amounts (packages/agent/src/money.ts)."""
    if isinstance(value, dict):
        pesewas = value.get("pesewas")
        if isinstance(pesewas, int) and not isinstance(pesewas, bool) and isinstance(value.get("formatted"), str):
            yield pesewas
            return
        for item in value.values():
            yield from _money_values(item)
    elif isinstance(value, list):
        for item in value:
            yield from _money_values(item)
