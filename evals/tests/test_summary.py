import json
from pathlib import Path

import pytest

from akonta_evals.report import build_report, write_report_json
from akonta_evals.summary import MAX_ANSWER_CHARS, main, render_failure, render_summary

from sample_run import CASES, RESULTS, VERDICTS


@pytest.fixture
def report_path(tmp_path: Path) -> Path:
    path = tmp_path / "latest.json"
    write_report_json(build_report(CASES, VERDICTS, RESULTS, model="claude-test"), path)
    return path


def load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def test_leads_with_the_score_and_the_published_tables(report_path: Path) -> None:
    summary = render_summary(load(report_path))
    assert summary.startswith("## Akonta evals: 1/3 passed with `claude-test`\n")
    assert "| Accuracy (cases passed) | **33.3%** (1/3) |" in summary
    assert "| revenue | 1/2 (50.0%) |" in summary


def test_folds_each_failed_case_with_its_reasons_and_answer(report_path: Path) -> None:
    summary = render_summary(load(report_path))
    assert "### Failed cases (2)" in summary
    assert "<summary><code>b</code> (answered)</summary>" in summary
    assert "<blockquote>GHS 120.00</blockquote>" in summary
    assert "<summary><code>c</code> (timeout)</summary>" in summary
    assert "<code>a</code>" not in summary


def test_a_clean_run_has_no_failures_section(report_path: Path) -> None:
    report = load(report_path)
    report["verdicts"] = [verdict for verdict in report["verdicts"] if verdict["passed"]]
    assert "Failed cases" not in render_summary(report)


def test_escapes_model_text_and_keeps_it_on_one_block() -> None:
    block = render_failure(
        {"case_id": "x", "outcome": "answered", "failures": ["missing <b>"], "answer": "</details>\n| a | b |"}
    )
    assert "</details>\n" not in block
    assert "&lt;/details&gt;<br>| a | b |" in block
    assert "<li>missing &lt;b&gt;</li>" in block
    assert block.count("</details>") == 1


def test_cuts_long_answers() -> None:
    block = render_failure({"case_id": "x", "outcome": "answered", "failures": [], "answer": "y" * 5_000})
    assert "y" * MAX_ANSWER_CHARS + " …</blockquote>" in block
    assert "y" * (MAX_ANSWER_CHARS + 1) not in block


def test_main_prints_the_summary(report_path: Path, capsys) -> None:
    assert main(["--report", str(report_path)]) == 0
    assert capsys.readouterr().out.startswith("## Akonta evals: 1/3 passed")


@pytest.mark.parametrize("content", [None, "not json", "[1, 2]", '{"passed": 1}'])
def test_main_exits_2_without_a_usable_report(tmp_path: Path, content: str | None, capsys) -> None:
    path = tmp_path / "latest.json"
    if content is not None:
        path.write_text(content, encoding="utf-8")
    assert main(["--report", str(path)]) == 2
    captured = capsys.readouterr()
    assert captured.out == ""
    assert "Cannot summarise the run" in captured.err
