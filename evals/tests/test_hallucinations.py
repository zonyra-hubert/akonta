from typing import Any

from akonta_evals.hallucinations import is_shown, tool_amounts, ungrounded_amounts
from akonta_evals.models import Answered, Failed


def money(pesewas: int, formatted: str) -> dict[str, Any]:
    return {"pesewas": pesewas, "formatted": formatted}


REVENUE_TODAY = {
    "name": "get_revenue",
    "input": {"period": "today"},
    "ok": True,
    "output": {"period": "today", "first_day": "2026-12-18", "last_day": "2026-12-18", "revenue": money(11500, "GHS 115.00")},
}
UNPAID = {
    "name": "list_unpaid_invoices",
    "input": {},
    "ok": True,
    "output": {
        "invoices": [
            {"number": "INV-0002", "amount": money(50000, "GHS 500.00"), "paid": money(0, "GHS 0.00"), "due": money(50000, "GHS 500.00")},
            {"number": "INV-0003", "amount": money(60000, "GHS 600.00"), "paid": money(40000, "GHS 400.00"), "due": money(20000, "GHS 200.00")},
        ],
        "total_count": 2,
        "total_due": money(70000, "GHS 700.00"),
    },
}


def answered(answer: str, *calls: dict[str, Any], stop_reason: str = "answered") -> Answered:
    return Answered.model_validate(
        {
            "id": "c",
            "ok": True,
            "answer": answer,
            "stopReason": stop_reason,
            "steps": 2,
            "corrections": 0,
            "toolCalls": list(calls),
            "usage": {"inputTokens": 1, "outputTokens": 1},
            "durationMs": 1,
        }
    )


FAILED = Failed.model_validate({"id": "c", "ok": False, "error": {"code": "timeout", "message": "slow"}, "durationMs": 1})


class TestToolAmounts:
    def test_collects_money_fields_at_any_depth(self) -> None:
        assert tool_amounts(answered("", REVENUE_TODAY, UNPAID)) == {11500, 50000, 0, 60000, 40000, 20000, 70000}

    def test_ignores_failed_calls_and_numbers_that_are_not_money(self) -> None:
        failed = {"name": "get_revenue", "input": {}, "ok": False, "error": {"code": "invalid_input", "message": "bad"}}
        counts_only = {"name": "find_payment", "input": {}, "ok": True, "output": {"total_count": 4, "limit": 5}}
        assert tool_amounts(answered("", failed, counts_only)) == frozenset()

    def test_does_not_mistake_a_flag_for_pesewas(self) -> None:
        odd = {"name": "find_payment", "input": {}, "ok": True, "output": {"x": {"pesewas": True, "formatted": "GHS 0.01"}}}
        assert tool_amounts(answered("", odd)) == frozenset()


class TestUngroundedAmounts:
    def test_an_answer_quoting_the_tools_is_grounded(self) -> None:
        assert ungrounded_amounts("How much today?", answered("You made GHS 115.00 today.", REVENUE_TODAY)) == ()

    def test_matches_by_value_however_the_amount_is_written(self) -> None:
        assert ungrounded_amounts("q", answered("Kofi owes 200 cedis, Ama GH₵500.", UNPAID)) == ()

    def test_flags_a_total_the_model_worked_out_itself(self) -> None:
        found = ungrounded_amounts("q", answered("INV-0002 and INV-0003 come to GHS 1,100.00.", UNPAID))
        assert [(amount.pesewas, amount.text) for amount in found] == [(110000, "GHS 1,100.00")]

    def test_flags_figures_stated_without_calling_any_tool(self) -> None:
        assert [amount.pesewas for amount in ungrounded_amounts("q", answered("About GHS 120.00."))] == [12000]

    def test_an_amount_from_the_question_may_be_repeated(self) -> None:
        answer = answered("No: you made GHS 115.00 today, not GHS 600.00.", REVENUE_TODAY)
        assert ungrounded_amounts("I made GHS 600 today, right?", answer) == ()

    def test_answers_the_owner_never_sees_cannot_hallucinate(self) -> None:
        withheld = answered("You made GHS 999.00.", stop_reason="ungrounded")
        assert ungrounded_amounts("q", withheld) == ()
        assert ungrounded_amounts("q", answered("GHS 999.00", stop_reason="max_steps")) == ()
        assert ungrounded_amounts("q", FAILED) == ()


def test_only_answered_runs_are_shown() -> None:
    assert is_shown(answered("hi"))
    assert not is_shown(answered("", stop_reason="ungrounded"))
    assert not is_shown(answered("", stop_reason="refused"))
    assert not is_shown(FAILED)
