import json
import sys
from pathlib import Path

import pytest

from akonta_evals.__main__ import main

FAKE_RUNNER = [sys.executable, str(Path(__file__).with_name("fake_runner.py"))]


@pytest.fixture
def cases_dir(tmp_path: Path) -> Path:
    """Two cases the fake runner's echo answers: one passes, one fails."""
    directory = tmp_path / "cases"
    directory.mkdir()
    cases = [
        {"id": "echo-pass", "category": "revenue", "question": "GHS 115.00", "expect": {"amounts": ["GHS 115.00"]}},
        {"id": "echo-fail", "category": "payments", "question": "nothing", "expect": {"mentions": ["AKN-1"]}},
    ]
    (directory / "core.json").write_text(json.dumps({"description": "test", "cases": cases}))
    return directory


def run(cases_dir: Path, tmp_path: Path, *extra: str) -> int:
    report = tmp_path / "report.json"
    return main(["--cases-dir", str(cases_dir), "--report", str(report), *extra], command=FAKE_RUNNER)


def test_exits_1_when_any_case_fails_and_writes_the_report(cases_dir: Path, tmp_path: Path, capsys) -> None:
    assert run(cases_dir, tmp_path) == 1
    out = capsys.readouterr().out
    assert out.startswith("Akonta evals: 1/2 passed (50%)")
    assert "FAIL echo-fail [answered]" in out
    assert json.loads((tmp_path / "report.json").read_text())["passed"] == 1


def test_exits_0_when_every_selected_case_passes(cases_dir: Path, tmp_path: Path) -> None:
    assert run(cases_dir, tmp_path, "--case", "echo-pass") == 0


def test_selects_by_category(cases_dir: Path, tmp_path: Path, capsys) -> None:
    assert run(cases_dir, tmp_path, "--category", "payments") == 1
    assert "0/1 passed" in capsys.readouterr().out


def test_records_the_model_asked_for(cases_dir: Path, tmp_path: Path, capsys) -> None:
    run(cases_dir, tmp_path, "--model", "claude-test")
    assert "with claude-test" in capsys.readouterr().out


def test_exits_2_for_unknown_cases_or_unusable_case_files(cases_dir: Path, tmp_path: Path, capsys) -> None:
    assert run(cases_dir, tmp_path, "--case", "nope") == 2
    assert "unknown ids: ['nope']" in capsys.readouterr().err
    (cases_dir / "core.json").write_text('{"description": "x", "cases": [{"id": "Bad Id"}]}')
    assert run(cases_dir, tmp_path) == 2
    assert "Cannot load the cases" in capsys.readouterr().err


def test_limits_pass_a_run_that_meets_them(cases_dir: Path, tmp_path: Path, capsys) -> None:
    # 1 of 2 cases passes; the echo runner never makes up an amount.
    assert run(cases_dir, tmp_path, "--min-accuracy", "50%", "--max-hallucination-rate", "0") == 0
    assert "did not pass" not in capsys.readouterr().err


def test_limits_fail_a_run_that_misses_them_and_say_why(cases_dir: Path, tmp_path: Path, capsys) -> None:
    assert run(cases_dir, tmp_path, "--min-accuracy", "0.9") == 1
    assert "The run did not pass: accuracy 50.0% is below the minimum 90.0%" in capsys.readouterr().err


def test_refuses_a_limit_outside_zero_to_one(cases_dir: Path, tmp_path: Path, capsys) -> None:
    with pytest.raises(SystemExit) as exit_info:
        run(cases_dir, tmp_path, "--max-hallucination-rate", "5")
    assert exit_info.value.code == 2
    assert "outside 0 to 1" in capsys.readouterr().err
