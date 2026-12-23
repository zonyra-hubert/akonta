"""Reads the figures an answer states, however the model happened to write them.

The agent is told to quote amounts as the tools format them ("GHS 1,250.00"), but a scorer that
only accepted that exact text would fail correct answers for style. Amounts are therefore
compared by value in pesewas, and counts by number, whether written in digits or words.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

PESEWAS_PER_CEDI = 100

# 1,215.00 or 1215 or 1215.5; grouped thousands must be groups of exactly three digits.
_NUMBER = r"\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?"
_PREFIX = r"GHS|GH₵|GH¢|GHC|₵|¢"
_SUFFIX = r"cedis|cedi|GHS"

_PREFIXED = re.compile(
    rf"(?P<sign>-)?\s?(?:{_PREFIX})\s?(?P<inner>-)?\s?(?P<number>{_NUMBER})(?![\d,]*\d)", re.IGNORECASE
)
_SUFFIXED = re.compile(rf"(?P<sign>-)?(?<![\d.,])(?P<number>{_NUMBER})\s?(?:{_SUFFIX})\b", re.IGNORECASE)
_STRICT_AMOUNT = re.compile(rf"^(?P<sign>-)?GHS (?P<number>{_NUMBER})$")

# Tokens that contain digits but are not counts.
_REFERENCE = re.compile(r"\b[A-Z]{2,}-\d+\b")
_DATE = re.compile(r"\b\d{4}-\d{2}-\d{2}\b")
_TIME = re.compile(r"\b\d{1,2}:\d{2}(?::\d{2})?\b")
_DECIMAL = re.compile(r"\d+(?:,\d{3})*\.\d+")
_INTEGER = re.compile(r"(?<![\d,.])\d{1,3}(?:,\d{3})+(?![\d,.]*\d)|(?<![\d,.])\d+(?![\d.,]*\d)")

_NUMBER_WORDS = {
    word: value
    for value, word in enumerate(
        "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen"
        " fifteen sixteen seventeen eighteen nineteen twenty".split()
    )
}
_NUMBER_WORD = re.compile(r"\b(" + "|".join(_NUMBER_WORDS) + r")\b", re.IGNORECASE)


@dataclass(frozen=True)
class Amount:
    """An amount of money found in an answer."""

    pesewas: int
    #: Exactly as the answer wrote it, for failure messages.
    text: str


def to_pesewas(number: str, negative: bool = False) -> int:
    """Converts "1,215.5" to 121550 exactly: no floats involved."""
    whole, _, fraction = number.replace(",", "").partition(".")
    pesewas = int(whole) * PESEWAS_PER_CEDI + int((fraction + "00")[:2])
    return -pesewas if negative else pesewas


def parse_amount(text: str) -> int:
    """Reads an amount written the way the tools format it, such as "GHS 1,215.00" or
    "-GHS 15.00". Used for the expected figures in cases, so it is strict on purpose.

    Raises ValueError for anything else.
    """
    match = _STRICT_AMOUNT.match(text.strip())
    if not match:
        raise ValueError(f'{text!r} is not an amount like "GHS 1,215.00"')
    return to_pesewas(match["number"], negative=match["sign"] is not None)


def format_amount(pesewas: int) -> str:
    """The tools' own format: GHS 1,215.00, with a leading minus for negatives."""
    sign = "-" if pesewas < 0 else ""
    cedis, rest = divmod(abs(pesewas), PESEWAS_PER_CEDI)
    return f"{sign}GHS {cedis:,}.{rest:02d}"


def find_amounts(answer: str) -> list[Amount]:
    """Every amount of money the answer states, in order: "GHS 1,215.00", "GH₵1215", "₵50",
    "1,215 cedis", "-GHS 15.00". Bare numbers are never money."""
    found: list[tuple[int, Amount]] = []
    taken: list[range] = []
    for pattern in (_PREFIXED, _SUFFIXED):
        for match in pattern.finditer(answer):
            span = range(*match.span())
            if any(span.start < other.stop and other.start < span.stop for other in taken):
                continue
            negative = match["sign"] is not None or (match.groupdict().get("inner") is not None)
            taken.append(span)
            found.append(
                (span.start, Amount(to_pesewas(match["number"], negative), match.group(0).strip()))
            )
    return [amount for _, amount in sorted(found, key=lambda item: item[0])]


def find_counts(answer: str) -> set[int]:
    """Whole numbers the answer states that are not amounts, dates, times, decimals or parts of
    references like INV-0002: what "you have 5 unpaid invoices" or "five" is read as."""
    text = answer
    for pattern in (_PREFIXED, _SUFFIXED, _REFERENCE, _DATE, _TIME, _DECIMAL):
        text = pattern.sub(" ", text)
    counts = {int(match.group(0).replace(",", "")) for match in _INTEGER.finditer(text)}
    counts.update(_NUMBER_WORDS[match.group(1).lower()] for match in _NUMBER_WORD.finditer(text))
    return counts
