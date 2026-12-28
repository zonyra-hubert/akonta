import json
from pathlib import Path
from typing import Any

import pytest

from akonta_evals.cases import load_cases
from akonta_evals.publish import (
    DEFAULT_README,
    END,
    START,
    PublishError,
    check_complete,
    main,
    render_results,
    replace_results,
)

SUITE_SIZE = len(load_cases())


def report(**overrides: Any) -> dict[str, Any]:
    return {
        "created_at": "2026-12-24T10:00:00+00:00",
        "model": "claude-test",
        "passed": 45,
        "total": SUITE_SIZE,
        "accuracy": 45 / SUITE_SIZE,
        "by_category": {"revenue": {"passed": 12, "total": 13, "accuracy": 12 / 13}},
        "shown": 50,
        "hallucinated": 1,
        "hallucination_rate": 0.02,
        "withheld": 2,
        **overrides,
    }


README = f"# Akonta\n\n## Evals\n\n{START}\n_Not measured yet._\n{END}\n\n## Licence\n"


def test_renders_accuracy_hallucination_rate_and_categories() -> None:
    block = render_results(report())
    assert block.startswith(f"Measured with `claude-test` on 2026-12-24 over {SUITE_SIZE} questions")
    assert f"| Accuracy (cases passed) | **{45 / SUITE_SIZE * 100:.1f}%** (45/{SUITE_SIZE}) |" in block
    assert "| Hallucination rate (shown answers with a made-up amount) | **2.0%** (1/50) |" in block
    assert "| Answers withheld by the guardrail | 2 |" in block
    assert "| revenue | 12/13 (92.3%) |" in block


def test_names_the_default_model_when_the_report_has_none() -> None:
    assert "Measured with `the default model`" in render_results(report(model=None))


def test_refuses_a_report_from_before_hallucinations_were_counted() -> None:
    old = report()
    del old["hallucination_rate"]
    with pytest.raises(PublishError, match="hallucination_rate"):
        render_results(old)


def test_replaces_only_the_block_between_the_markers() -> None:
    updated = replace_results(README, "NEW")
    assert updated == f"# Akonta\n\n## Evals\n\n{START}\nNEW\n{END}\n\n## Licence\n"
    assert replace_results(updated, "AGAIN").count("NEW") == 0


@pytest.mark.parametrize("readme", ["# no markers", f"{END}\n{START}", f"{START}{END}{START}{END}"])
def test_refuses_a_readme_without_exactly_one_block(readme: str) -> None:
    with pytest.raises(PublishError, match="exactly one"):
        replace_results(readme, "x")


def test_refuses_a_partial_run() -> None:
    check_complete(report(), SUITE_SIZE)
    with pytest.raises(PublishError, match=f"covers 3 of {SUITE_SIZE}"):
        check_complete(report(total=3), SUITE_SIZE)


def test_main_updates_the_readme_from_the_saved_report(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    saved, readme = tmp_path / "latest.json", tmp_path / "README.md"
    saved.write_text(json.dumps(report()))
    readme.write_text(README)
    assert main(["--report", str(saved), "--readme", str(readme)]) == 0
    assert "| Answers withheld by the guardrail | 2 |" in readme.read_text()
    assert "2.0% hallucination rate" in capsys.readouterr().out


def test_main_leaves_the_readme_alone_when_it_cannot_publish(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    readme = tmp_path / "README.md"
    readme.write_text(README)
    assert main(["--report", str(tmp_path / "missing.json"), "--readme", str(readme)]) == 2
    assert "run `pnpm evals` first" in capsys.readouterr().err
    partial = tmp_path / "partial.json"
    partial.write_text(json.dumps(report(total=1)))
    assert main(["--report", str(partial), "--readme", str(readme)]) == 2
    assert readme.read_text() == README


def test_the_repo_readme_has_a_results_block_to_publish_into() -> None:
    assert "NEW" in replace_results(DEFAULT_README.read_text(encoding="utf-8"), "NEW")
