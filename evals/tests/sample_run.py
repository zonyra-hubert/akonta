"""A small scored run shared by the report, gate and summary tests: one case passes, one states
a made-up amount (GHS 120.00) and one times out."""

from akonta_evals.models import Answered, Case, Failed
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
