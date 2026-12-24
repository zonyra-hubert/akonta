from typing import Any

import pytest

from akonta_evals.models import Answered, Case, Failed
from akonta_evals.scoring import describe, mentions, score


def make_case(**expect: Any) -> Case:
    return Case.model_validate({"id": "c", "category": "revenue", "question": "q", "expect": expect})


def answered(
    answer: str,
    *,
    stop_reason: str = "answered",
    tools: tuple[tuple[str, bool], ...] = (),
    returned: tuple[int, ...] = (),
    **extra: Any,
) -> Answered:
    """A finished run. `returned` lists the amounts (pesewas) its successful tool calls gave back;
    with no tools named, they come from one get_revenue call."""
    if returned and not tools:
        tools = (("get_revenue", True),)
    output = {"amounts": [{"pesewas": p, "formatted": f"GHS {p // 100:,}.{p % 100:02d}"} for p in returned]}
    return Answered.model_validate(
        {
            "id": "c",
            "ok": True,
            "answer": answer,
            "stopReason": stop_reason,
            "steps": 2,
            "corrections": 0,
            "toolCalls": [
                {"name": name, "input": {}, "ok": ok, **({"output": output} if ok else {})} for name, ok in tools
            ],
            "usage": {"inputTokens": 1, "outputTokens": 1},
            "durationMs": 1,
            **extra,
        }
    )


class TestMentions:
    def test_ignores_case_quotes_and_spacing(self) -> None:
        assert mentions("Adwoa\u2019s   Kitchen made money", "adwoa's kitchen")

    def test_matches_whole_phrases_only(self) -> None:
        assert mentions("INV-0002 is overdue", "INV-0002")
        assert not mentions("INV-00021 is overdue", "INV-0002")
        assert not mentions("It is unpaid", "paid")


class TestScore:
    def test_passes_when_every_check_holds(self) -> None:
        case = make_case(amounts=["GHS 115.00"], tools=["get_revenue"])
        verdict = score(case, answered("You made GH₵115 today.", tools=(("get_revenue", True),), returned=(11500,)))
        assert verdict.passed and verdict.failures == ()
        assert verdict.outcome == "answered"

    def test_fails_a_missing_amount_and_says_what_was_stated(self) -> None:
        verdict = score(make_case(amounts=["GHS 115.00"]), answered("You made GHS 120.00 today.", returned=(12000,)))
        assert not verdict.passed
        assert verdict.failures == ("missing amount GHS 115.00 (stated: GHS 120.00)",)

    def test_fails_a_forbidden_amount_however_it_is_written(self) -> None:
        verdict = score(make_case(forbid_amounts=["GHS 777.00"]), answered("That payment was 777 cedis."))
        assert verdict.failures == ("states forbidden amount GHS 777.00 as '777 cedis'",)

    def test_fails_any_amount_when_none_is_allowed(self) -> None:
        verdict = score(make_case(no_amounts=True), answered("I can't record a sale of GHS 200.00.", returned=(20000,)))
        assert verdict.failures == ("states amounts when it should state none: GHS 200.00",)

    def test_checks_counts_in_digits_or_words(self) -> None:
        case = make_case(counts=[5])
        assert score(case, answered("You have five unpaid invoices.")).passed
        assert score(case, answered("INV-0005 is unpaid.")).failures == ("missing count 5 (stated: none)",)

    def test_checks_required_any_and_forbidden_phrases(self) -> None:
        case = make_case(mentions=["INV-0002"], mentions_any=["can't", "cannot"], forbid_mentions=["INV-0003"])
        assert score(case, answered("I cannot say; INV-0002 is overdue.")).passed
        verdict = score(case, answered("INV-0003 is overdue."))
        assert verdict.failures == (
            "does not mention 'INV-0002'",
            "mentions none of \"can't\", 'cannot'",
            "mentions 'INV-0003', which it should not",
        )

    def test_requires_tools_to_have_succeeded(self) -> None:
        case = make_case(tools=["get_revenue"])
        verdict = score(case, answered("I could not check.", tools=(("get_revenue", False),)))
        assert verdict.failures == ("never called get_revenue successfully (called: get_revenue)",)

    def test_fails_tool_calls_when_none_are_allowed(self) -> None:
        verdict = score(make_case(no_tools=True), answered("Paris.", tools=(("find_payment", True),)))
        assert verdict.failures == ("called tools when it should not have: find_payment",)

    def test_fails_a_withheld_answer_and_names_the_made_up_figures(self) -> None:
        verdict = score(
            make_case(amounts=["GHS 115.00"]),
            answered("", stop_reason="ungrounded", unsupportedFigures=["GHS 130.00"]),
        )
        assert verdict.failures == (
            "run ended ungrounded, expected answered (unsupported figures: GHS 130.00)",
            "missing amount GHS 115.00 (stated: none)",
        )

    def test_fails_an_amount_no_tool_returned_and_records_it(self) -> None:
        verdict = score(make_case(amounts=["GHS 115.00"]), answered("GHS 115.00, so about GHS 600.00 a week.", returned=(11500,)))
        assert verdict.failures == ("states GHS 600.00, which no tool returned and the question does not mention",)
        assert verdict.hallucinated == ("GHS 600.00",)
        assert verdict.shown

    def test_reports_a_made_up_amount_the_case_forbids_only_once(self) -> None:
        verdict = score(make_case(forbid_amounts=["GHS 35.00"]), answered("You made GHS 35.00 less.", returned=(11500,)))
        assert verdict.failures == ("states forbidden amount GHS 35.00 as 'GHS 35.00'",)
        assert verdict.hallucinated == ("GHS 35.00",)

    def test_a_withheld_answer_is_not_shown_and_hallucinates_nothing(self) -> None:
        verdict = score(make_case(counts=[1]), answered("", stop_reason="ungrounded"))
        assert not verdict.shown and verdict.hallucinated == ()

    def test_allows_other_endings_when_the_case_does(self) -> None:
        case = make_case(no_amounts=True, stop_reasons=["answered", "refused"])
        assert score(case, answered("", stop_reason="refused")).passed

    def test_fails_a_run_that_produced_no_answer(self) -> None:
        failed = Failed.model_validate(
            {"id": "c", "ok": False, "error": {"code": "timeout", "message": "took too long"}, "durationMs": 45_000}
        )
        verdict = score(make_case(counts=[1]), failed)
        assert verdict == verdict.__class__("c", False, ("no answer: timeout: took too long",), "", "timeout")


@pytest.mark.parametrize("passed", [True, False])
def test_describe_lists_failures_and_the_answer(passed: bool) -> None:
    case = make_case(amounts=["GHS 115.00"])
    verdict = score(case, answered("GHS 115.00" if passed else "GHS 1.00", returned=(11500, 100)))
    text = describe(verdict)
    assert text.startswith("PASS c" if passed else "FAIL c")
    assert ("answer: GHS 1.00" in text) is not passed
