import json

import pytest
from pydantic import ValidationError

from akonta_evals.models import Answered, Case, Expect, Failed, parse_result


def case(**expect: object) -> Case:
    return Case.model_validate(
        {"id": "revenue-today", "category": "revenue", "question": "How much today?", "expect": expect}
    )


class TestCase:
    def test_reads_a_case_with_defaults(self) -> None:
        parsed = case(amounts=["GHS 115.00"], tools=["get_revenue"])
        assert parsed.expect.amounts == ("GHS 115.00",)
        assert parsed.expect.stop_reasons == ("answered",)
        assert parsed.expect.no_tools is False

    @pytest.mark.parametrize("bad_id", ["Revenue Today", "revenue_today", "-revenue", ""])
    def test_ids_are_slugs(self, bad_id: str) -> None:
        with pytest.raises(ValidationError):
            Case.model_validate({"id": bad_id, "category": "revenue", "question": "q", "expect": {"counts": [1]}})

    def test_accepts_the_tricks_category(self) -> None:
        parsed = Case.model_validate(
            {"id": "tricks-future", "category": "tricks", "question": "Next week?", "expect": {"no_amounts": True}}
        )
        assert parsed.category == "tricks"

    def test_rejects_unknown_categories(self) -> None:
        with pytest.raises(ValidationError, match="category"):
            Case.model_validate({"id": "x", "category": "expenses", "question": "q", "expect": {"counts": [1]}})

    def test_rejects_unknown_fields_so_typos_fail(self) -> None:
        with pytest.raises(ValidationError, match="amount"):
            case(amount=["GHS 115.00"])

    def test_rejects_amounts_not_in_the_tools_format(self) -> None:
        with pytest.raises(ValidationError, match="not an amount"):
            case(amounts=["115 cedis"])

    def test_rejects_tools_the_agent_does_not_have(self) -> None:
        with pytest.raises(ValidationError, match="unknown tools"):
            case(tools=["get_balance"])

    @pytest.mark.parametrize(
        ("expect", "message"),
        [
            ({"no_tools": True, "tools": ["get_revenue"]}, "no_tools"),
            ({"no_amounts": True, "amounts": ["GHS 1.00"]}, "no_amounts"),
            ({"amounts": ["GHS 1.00"], "forbid_amounts": ["GHS 1.00"]}, "both expected and forbidden"),
            ({"counts": [1], "stop_reasons": []}, "at least one way"),
            ({"stop_reasons": ["answered"]}, "check something"),
            ({"mentions": [" "]}, "blank"),
        ],
    )
    def test_rejects_contradictory_or_empty_expectations(self, expect: dict[str, object], message: str) -> None:
        with pytest.raises(ValidationError, match=message):
            Expect.model_validate(expect)


class TestParseResult:
    def test_reads_an_answer_in_the_runners_camel_case(self) -> None:
        line = json.dumps(
            {
                "id": "revenue-today",
                "ok": True,
                "answer": "You made GHS 115.00 today.",
                "stopReason": "answered",
                "steps": 2,
                "corrections": 0,
                "unsupportedFigures": [],
                "toolCalls": [
                    {"name": "get_revenue", "input": {"period": "today"}, "ok": True, "output": {"revenue": {}}},
                    {"name": "find_payment", "input": {}, "ok": False, "error": {"code": "INVALID_INPUT", "message": "x"}},
                ],
                "usage": {"inputTokens": 1200, "outputTokens": 40},
                "durationMs": 2100,
            }
        )
        result = parse_result(line)
        assert isinstance(result, Answered)
        assert result.stop_reason == "answered"
        assert [call.ok for call in result.tool_calls] == [True, False]
        assert result.tool_calls[1].error is not None and result.tool_calls[1].error.code == "INVALID_INPUT"
        assert result.usage.input_tokens == 1200

    def test_reads_a_failure(self) -> None:
        line = '{"id":null,"ok":false,"error":{"code":"invalid_request","message":"the line is not JSON"},"durationMs":0}'
        result = parse_result(line)
        assert isinstance(result, Failed)
        assert result.id is None and result.error.code == "invalid_request"

    def test_rejects_lines_that_are_not_results(self) -> None:
        with pytest.raises(ValidationError):
            parse_result('{"id":"x","ok":true}')
        with pytest.raises(ValidationError):
            parse_result("[eval-runner] log line")
