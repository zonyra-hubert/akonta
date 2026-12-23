"""The eval itself: every case in cases/ asked of the real agent and scored pass or fail.

Marked `live` because it calls the Claude API through packages/eval-runner (build it first with
`pnpm build`). It skips when ANTHROPIC_API_KEY is unset, so `pytest evals` stays free and offline
by default; `pytest evals -m live` runs only this.
"""

from collections.abc import Callable

import pytest

from akonta_evals.cases import load_cases
from akonta_evals.models import Answered, Case, Failed
from akonta_evals.scoring import Verdict, describe, score

pytestmark = pytest.mark.live


@pytest.mark.parametrize("case", load_cases(), ids=lambda case: case.id)
def test_agent_answers_correctly(
    case: Case,
    live_results: dict[str, Answered | Failed],
    record_verdict: Callable[[Verdict], None],
) -> None:
    verdict = score(case, live_results[case.id])
    record_verdict(verdict)
    assert verdict.passed, f"{case.question}\n{describe(verdict)}"
