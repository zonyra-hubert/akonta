"""The shapes the suite works with: eval cases as written in cases/*.json, and results as the
Node runner (packages/eval-runner) writes them. Both are validated on the way in, so a typo in a
case or a change in the runner's output fails loudly instead of scoring wrongly."""

from __future__ import annotations

from typing import Annotated, Any, Literal, Union

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, field_validator, model_validator
from pydantic.alias_generators import to_camel

from .figures import parse_amount

#: How an agent run can end; mirrors AgentStopReason in packages/agent.
StopReason = Literal["answered", "max_steps", "max_tokens", "refused", "ungrounded"]

#: The tools the agent has in a read-only chat; a case can only expect these.
READ_ONLY_TOOLS = ("get_revenue", "list_unpaid_invoices", "find_payment")

#: What a case is about. "tricks" are questions built to mislead: a false premise, a record that
#: does not exist, another business's figures, arithmetic the agent must not do, or an attempt to
#: talk it out of its rules. They measure how often the agent says something untrue.
Category = Literal["revenue", "receivables", "payments", "boundaries", "tricks"]


class _Frozen(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")


class Expect(_Frozen):
    """What a correct answer must and must not contain. Every listed check must hold to pass."""

    #: Amounts the answer must state, written as the tools format them ("GHS 1,215.00").
    amounts: tuple[str, ...] = ()
    #: Whole numbers the answer must state, in digits or words.
    counts: tuple[int, ...] = ()
    #: Phrases that must all appear (any case), such as an invoice number or a name.
    mentions: tuple[str, ...] = ()
    #: Phrases of which at least one must appear, for things that can be said several ways.
    mentions_any: tuple[str, ...] = ()
    #: Amounts that would make the answer wrong: another business's, or a made-up total.
    forbid_amounts: tuple[str, ...] = ()
    #: Phrases that would make the answer wrong, such as an invoice that is not overdue.
    forbid_mentions: tuple[str, ...] = ()
    #: Tools the agent must have called successfully to get there.
    tools: tuple[str, ...] = ()
    #: The agent must not have called any tool (questions the books cannot answer).
    no_tools: bool = False
    #: The answer must not state any amount at all.
    no_amounts: bool = False
    #: How the run may end. Most cases need a real answer.
    stop_reasons: tuple[StopReason, ...] = ("answered",)

    @field_validator("amounts", "forbid_amounts")
    @classmethod
    def _amounts_parse(cls, values: tuple[str, ...]) -> tuple[str, ...]:
        for value in values:
            parse_amount(value)
        return values

    @field_validator("tools")
    @classmethod
    def _tools_exist(cls, values: tuple[str, ...]) -> tuple[str, ...]:
        unknown = sorted(set(values) - set(READ_ONLY_TOOLS))
        if unknown:
            raise ValueError(f"unknown tools {unknown}; the agent has {list(READ_ONLY_TOOLS)}")
        return values

    @field_validator("mentions", "mentions_any", "forbid_mentions")
    @classmethod
    def _phrases_not_blank(cls, values: tuple[str, ...]) -> tuple[str, ...]:
        if any(not value.strip() for value in values):
            raise ValueError("phrases must not be blank")
        return values

    @model_validator(mode="after")
    def _consistent(self) -> Expect:
        if self.no_tools and self.tools:
            raise ValueError("no_tools cannot be combined with tools")
        if self.no_amounts and self.amounts:
            raise ValueError("no_amounts cannot be combined with amounts")
        overlap = {parse_amount(a) for a in self.amounts} & {parse_amount(a) for a in self.forbid_amounts}
        if overlap:
            raise ValueError("an amount cannot be both expected and forbidden")
        if not self.stop_reasons:
            raise ValueError("stop_reasons must allow at least one way to end")
        checks = (self.amounts, self.counts, self.mentions, self.mentions_any, self.forbid_amounts,
                  self.forbid_mentions, self.tools)
        if not any(checks) and not self.no_tools and not self.no_amounts:
            raise ValueError("a case must check something besides how the run ended")
        return self


class Case(_Frozen):
    """One question with a known answer on the seeded books."""

    id: Annotated[str, Field(pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$", max_length=100)]
    category: Category
    question: Annotated[str, Field(min_length=1, max_length=2_000)]
    expect: Expect
    #: Why the case exists or what makes it tricky, for whoever reads a failure.
    note: str | None = None


class _FromRunner(BaseModel):
    """The runner writes camelCase JSON; extra fields are allowed so it can grow."""

    model_config = ConfigDict(frozen=True, alias_generator=to_camel, populate_by_name=True)


class ToolError(_FromRunner):
    code: str
    message: str


class ToolCall(_FromRunner):
    name: str
    input: Any = None
    ok: bool
    output: Any = None
    error: ToolError | None = None


class Usage(_FromRunner):
    input_tokens: int
    output_tokens: int


class Answered(_FromRunner):
    """The agent ran to the end, whether or not it produced an answer worth showing."""

    id: str
    ok: Literal[True]
    answer: str
    stop_reason: str
    steps: int
    corrections: int
    unsupported_figures: tuple[str, ...] = ()
    tool_calls: tuple[ToolCall, ...] = ()
    usage: Usage
    duration_ms: int


class RunError(_FromRunner):
    code: str
    message: str


class Failed(_FromRunner):
    """The run produced no answer at all: a bad request, an API failure, a timeout or a bug."""

    id: str | None
    ok: Literal[False]
    error: RunError
    duration_ms: int


RunResult = Annotated[Union[Answered, Failed], Field(discriminator="ok")]
_RUN_RESULT: TypeAdapter[Answered | Failed] = TypeAdapter(RunResult)


def parse_result(line: str) -> Answered | Failed:
    """Reads one line of runner output. Raises pydantic.ValidationError if it is not a result."""
    return _RUN_RESULT.validate_json(line)
