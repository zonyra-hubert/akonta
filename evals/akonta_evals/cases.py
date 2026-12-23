"""Loads eval cases from the JSON files in evals/cases."""

from __future__ import annotations

import json
from pathlib import Path

from pydantic import BaseModel, ConfigDict

from .models import Case

EVALS_DIR = Path(__file__).resolve().parent.parent
CASES_DIR = EVALS_DIR / "cases"
BOOKS_PATH = EVALS_DIR / "fixtures" / "books.json"


class CaseFile(BaseModel):
    """One file of cases: a sentence on what they cover, then the cases."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    description: str
    cases: tuple[Case, ...]


class InvalidCasesError(ValueError):
    """The case files cannot be used as they are."""


def load_case_file(path: Path) -> CaseFile:
    """Reads and validates one case file. Raises pydantic.ValidationError if a case is wrong."""
    return CaseFile.model_validate(json.loads(path.read_text(encoding="utf-8")))


def load_cases(directory: Path = CASES_DIR) -> tuple[Case, ...]:
    """Every case in every *.json file of the directory, in file-name order then file order.

    Raises InvalidCasesError if there are no cases or two cases share an id, since results are
    matched to cases by id.
    """
    cases = tuple(case for path in sorted(directory.glob("*.json")) for case in load_case_file(path).cases)
    if not cases:
        raise InvalidCasesError(f"no cases in {directory}")
    seen: set[str] = set()
    duplicates = sorted({case.id for case in cases if case.id in seen or seen.add(case.id)})
    if duplicates:
        raise InvalidCasesError(f"case ids used more than once: {', '.join(duplicates)}")
    return cases
