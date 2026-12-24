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


@pytest.mark.parametrize("case", CASES, ids=lambda case: case.id)
def test_invoice_numbers_and_references_exist_in_the_business_asked_about(case: Case) -> None:
    """A case about an invoice or payment the books do not have would test nothing."""
    numbers = {row["number"] for row in BOOKS["invoices"] if row["businessId"] == BUSINESS}
    references = {row["reference"] for row in BOOKS["payments"] if row["businessId"] == BUSINESS}
    phrases = [case.question, *case.expect.mentions, *case.expect.forbid_mentions]
    for phrase in phrases:
        for word in phrase.replace("?", " ").replace(".", " ").split():
            if word.startswith("INV-"):
                assert word in numbers, f"{case.id}: {word} is not an invoice of {BUSINESS}"
            if word.startswith("AKN-"):
                assert word in references, f"{case.id}: {word} is not a payment of {BUSINESS}"


def test_rejects_duplicate_ids_across_files(tmp_path: Path) -> None:
    case = {"id": "same", "category": "revenue", "question": "q", "expect": {"counts": [1]}}
    for name in ("a.json", "b.json"):
        (tmp_path / name).write_text(json.dumps({"description": name, "cases": [case]}))
    with pytest.raises(InvalidCasesError, match="same"):
        load_cases(tmp_path)


def test_rejects_an_empty_directory(tmp_path: Path) -> None:
    with pytest.raises(InvalidCasesError, match="no cases"):
        load_cases(tmp_path)
