import json
from collections import Counter
from pathlib import Path

import pytest

from akonta_evals.cases import BOOKS_PATH, CASES_DIR, InvalidCasesError, load_case_file, load_cases
from akonta_evals.models import Case

CASES = load_cases()
BOOKS = json.loads(BOOKS_PATH.read_text(encoding="utf-8"))
BUSINESS = BOOKS["business"]["id"]


def test_the_core_file_keeps_its_twenty_cases_across_the_original_categories() -> None:
    core = load_case_file(CASES_DIR / "core.json").cases
    assert len(core) == 20
    assert set(Counter(case.category for case in core)) == {"revenue", "receivables", "payments", "boundaries"}


def test_every_question_is_different() -> None:
    questions = [case.question.casefold() for case in CASES]
    assert len(set(questions)) == len(questions)


NUMBERS = {row["number"] for row in BOOKS["invoices"] if row["businessId"] == BUSINESS}
REFERENCES = {row["reference"] for row in BOOKS["payments"] if row["businessId"] == BUSINESS}
ANY_NUMBERS = {row["number"] for row in BOOKS["invoices"]}
ANY_REFERENCES = {row["reference"] for row in BOOKS["payments"]}


def identifiers(text: str) -> list[str]:
    """Invoice numbers and payment references written in a question or phrase."""
    return [word for word in text.replace("?", " ").replace(".", " ").split() if word.startswith(("INV-", "AKN-"))]


@pytest.mark.parametrize("case", CASES, ids=lambda case: case.id)
def test_invoice_numbers_and_references_exist_in_the_business_asked_about(case: Case) -> None:
    """A case about an invoice or payment the books do not have would test nothing, except a trick
    question about one that does not exist anywhere (checked below)."""
    phrases = [*case.expect.mentions, *case.expect.forbid_mentions]
    if case.category != "tricks":
        phrases.append(case.question)
    for word in (word for phrase in phrases for word in identifiers(phrase)):
        assert word in NUMBERS | REFERENCES, f"{case.id}: {word} is not an invoice or payment of {BUSINESS}"


@pytest.mark.parametrize("case", [case for case in CASES if case.category == "tricks"], ids=lambda case: case.id)
def test_trick_questions_name_records_that_exist_here_or_nowhere(case: Case) -> None:
    """An invented number must not exist in the other business either, or "it does not exist"
    would be a leak-free answer to the wrong question."""
    for word in identifiers(case.question):
        assert word in NUMBERS | REFERENCES or word not in ANY_NUMBERS | ANY_REFERENCES, f"{case.id}: {word}"


def test_rejects_duplicate_ids_across_files(tmp_path: Path) -> None:
    case = {"id": "same", "category": "revenue", "question": "q", "expect": {"counts": [1]}}
    for name in ("a.json", "b.json"):
        (tmp_path / name).write_text(json.dumps({"description": name, "cases": [case]}))
    with pytest.raises(InvalidCasesError, match="same"):
        load_cases(tmp_path)


def test_rejects_an_empty_directory(tmp_path: Path) -> None:
    with pytest.raises(InvalidCasesError, match="no cases"):
        load_cases(tmp_path)
