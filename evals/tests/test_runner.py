import sys
from pathlib import Path

import pytest

from akonta_evals.models import Answered, Case
from akonta_evals.runner import RunnerError, read_dotenv, run_cases, runner_environment, runner_missing_reason

FAKE_RUNNER = [sys.executable, str(Path(__file__).with_name("fake_runner.py"))]


def make_case(case_id: str, question: str) -> Case:
    return Case.model_validate({"id": case_id, "category": "revenue", "question": question, "expect": {"counts": [1]}})


CASES = [make_case("one", "How much today?"), make_case("two", "Who owes me?")]


def run(mode: str, **env: str) -> dict:
    return run_cases(CASES, command=FAKE_RUNNER, env={"FAKE_RUNNER_MODE": mode, **env}, timeout=30)


def test_returns_one_result_per_case_by_id() -> None:
    results = run("answer")
    assert list(results) == ["one", "two"]
    assert isinstance(results["two"], Answered) and results["two"].answer == "echo: Who owes me?"


def test_passes_the_environment_through() -> None:
    results = run("env", ANTHROPIC_MODEL="claude-test")
    assert {result.answer for result in results.values() if isinstance(result, Answered)} == {"claude-test"}


def test_no_cases_needs_no_runner() -> None:
    assert run_cases([], command=["definitely-not-a-command"]) == {}


@pytest.mark.parametrize(
    ("mode", "message"),
    [
        ("crash", "exited with 2:\nANTHROPIC_API_KEY is required"),
        ("garbage", "line 1 of the runner's output is not a result"),
        ("skip", "missing: ['two']"),
        ("duplicate", "answered one twice"),
    ],
)
def test_refuses_output_that_breaks_the_protocol(mode: str, message: str) -> None:
    with pytest.raises(RunnerError, match=message.replace("[", r"\[").replace("]", r"\]")):
        run(mode)


def test_reports_a_runner_that_cannot_start() -> None:
    with pytest.raises(RunnerError, match="could not start"):
        run_cases(CASES, command=["/nonexistent/akonta-eval-runner"], env={})


def test_an_explicit_command_is_always_available() -> None:
    assert runner_missing_reason(FAKE_RUNNER) is None


class TestEnvironment:
    def test_reads_a_dotenv_file(self, tmp_path: Path) -> None:
        dotenv = tmp_path / ".env"
        dotenv.write_text(
            "# comment\n\nANTHROPIC_API_KEY=sk-ant-abc\nexport ANTHROPIC_MODEL='claude-x'\nAGENT_MAX_STEPS=\"8\"\nnot a pair\n"
        )
        assert read_dotenv(dotenv) == {
            "ANTHROPIC_API_KEY": "sk-ant-abc",
            "ANTHROPIC_MODEL": "claude-x",
            "AGENT_MAX_STEPS": "8",
        }

    def test_a_missing_dotenv_file_is_empty(self, tmp_path: Path) -> None:
        assert read_dotenv(tmp_path / ".env") == {}

    def test_fills_only_the_runner_variables_the_environment_leaves_unset(self) -> None:
        env = runner_environment(
            {"PATH": "/bin", "ANTHROPIC_MODEL": "from-env", "ANTHROPIC_API_KEY": ""},
            {"ANTHROPIC_API_KEY": "sk-ant-file", "ANTHROPIC_MODEL": "from-file", "DATABASE_URL": "postgres://x"},
        )
        assert env == {"PATH": "/bin", "ANTHROPIC_MODEL": "from-env", "ANTHROPIC_API_KEY": "sk-ant-file"}
