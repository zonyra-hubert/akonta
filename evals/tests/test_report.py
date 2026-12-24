import json
from pathlib import Path

from akonta_evals.models import Answered, Case, Failed
from akonta_evals.report import Tally, build_report, format_report, write_report_json
from akonta_evals.scoring import score


def make_case(case_id: str, category: str) -> Case:
    return Case.model_validate(
        {"id": case_id, "category": category, "question": "q", "expect": {"amounts": ["GHS 115.00"]}}
    )


def answered(case_id: str, answer: str) -> Answered:
    return Answered.model_validate(
        {
            "id": case_id,
            "ok": True,
            "answer": answer,
            "stopReason": "answered",
            "steps": 2,
            "corrections": 0,
            "toolCalls": [
                {
                    "name": "get_revenue",
                    "input": {"period": "today"},
                    "ok": True,
                    "output": {"revenue": {"pesewas": 11500, "formatted": "GHS 115.00"}},
                }
            ],
            "usage": {"inputTokens": 1_000, "outputTokens": 50},
            "durationMs": 1_500,
        }
    )


CASES = [make_case("a", "revenue"), make_case("b", "revenue"), make_case("c", "payments")]
RESULTS = {
    "a": answered("a", "GHS 115.00"),
    "b": answered("b", "GHS 120.00"),
    "c": Failed.model_validate({"id": "c", "ok": False, "error": {"code": "timeout", "message": "slow"}, "durationMs": 500}),
}
VERDICTS = {case.id: score(case, RESULTS[case.id]) for case in CASES}


def test_tally_accuracy_handles_no_cases() -> None:
    assert Tally(0, 0).accuracy == 0.0
    assert Tally(3, 4).accuracy == 0.75


def test_tallies_overall_by_category_and_cost() -> None:
    report = build_report(CASES, VERDICTS, RESULTS, model="claude-test")
    assert report.overall == Tally(1, 3)
    assert report.by_category == {"revenue": Tally(1, 2), "payments": Tally(0, 1)}
    assert (report.input_tokens, report.output_tokens, report.duration_ms) == (2_000, 100, 3_500)
    assert [verdict.case_id for verdict in report.failures] == ["b", "c"]


def test_counts_hallucinations_over_shown_answers_only() -> None:
    report = build_report(CASES, VERDICTS, RESULTS)
    # a and b were shown; b made up GHS 120.00; c never produced an answer.
    assert (report.shown, report.hallucinated, report.withheld) == (2, 1, 0)
    assert report.hallucination_rate == 0.5


def test_a_withheld_answer_is_counted_but_not_as_a_hallucination() -> None:
    withheld = answered("a", "")
    withheld = withheld.model_copy(update={"stop_reason": "ungrounded"})
    results = {**RESULTS, "a": withheld}
    verdicts = {case.id: score(case, results[case.id]) for case in CASES}
    report = build_report(CASES, verdicts, results)
    assert (report.shown, report.hallucinated, report.withheld) == (1, 1, 1)


def test_hallucination_rate_is_zero_when_nothing_was_shown() -> None:
    results = {case.id: RESULTS["c"] for case in CASES}
    verdicts = {case.id: score(case, results[case.id]) for case in CASES}
    assert build_report(CASES, verdicts, results).hallucination_rate == 0.0


def test_formats_the_score_categories_and_every_failure() -> None:
    text = format_report(build_report(CASES, VERDICTS, RESULTS, model="claude-test"))
    assert text.splitlines()[0] == "Akonta evals: 1/3 passed (33%) with claude-test"
    assert "  revenue     1/2     50%\n  payments    0/1      0%" in text
    assert "hallucinations: 1 of 2 shown answers (50%); withheld by the guardrail: 0" in text
    assert "tokens: 2,000 in, 100 out; time: 3.5 s" in text
    assert (
        "FAIL b [answered]\n  - missing amount GHS 115.00 (stated: GHS 120.00)\n"
        "  - states GHS 120.00, which no tool returned and the question does not mention\n  answer: GHS 120.00"
    ) in text
    assert "FAIL c [timeout]\n  - no answer: timeout: slow" in text


def test_writes_every_verdict_as_json(tmp_path: Path) -> None:
    path = tmp_path / "results" / "latest.json"
    write_report_json(build_report(CASES, VERDICTS, RESULTS), path)
    saved = json.loads(path.read_text())
    assert (saved["passed"], saved["total"], saved["accuracy"]) == (1, 3, 0.3333)
    assert saved["by_category"]["payments"] == {"passed": 0, "total": 1, "accuracy": 0.0}
    assert (saved["shown"], saved["hallucinated"], saved["hallucination_rate"], saved["withheld"]) == (2, 1, 0.5, 0)
    assert [verdict["case_id"] for verdict in saved["verdicts"]] == ["a", "b", "c"]
    assert saved["verdicts"][1]["failures"] == [
        "missing amount GHS 115.00 (stated: GHS 120.00)",
        "states GHS 120.00, which no tool returned and the question does not mention",
    ]
    assert saved["verdicts"][1]["hallucinated"] == ["GHS 120.00"]
