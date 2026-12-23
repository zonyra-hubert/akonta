"""Drives the Node eval runner (packages/eval-runner): sends it every question as JSON Lines and
reads back one result per question.

The runner is the real agent (prompt, tools, loop and guardrail) over the seeded books, so this
module is the only place the Python suite touches TypeScript, and it does so through a process
boundary and a validated protocol.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from collections.abc import Mapping, Sequence
from pathlib import Path

from pydantic import ValidationError

from .cases import BOOKS_PATH, EVALS_DIR
from .models import Answered, Case, Failed, parse_result

REPO_ROOT = EVALS_DIR.parent
RUNNER_SCRIPT = REPO_ROOT / "packages" / "eval-runner" / "dist" / "cli.js"
DOTENV_PATH = REPO_ROOT / ".env"

#: Variables the runner reads; only these are taken from .env.
RUNNER_VARIABLES = ("ANTHROPIC_API_KEY", "ANTHROPIC_MODEL", "AGENT_MAX_STEPS", "AGENT_TIMEOUT_MS")

#: Generous per-question allowance on top of the agent's own deadline (45 s by default).
SECONDS_PER_QUESTION = 90

Result = Answered | Failed


class RunnerError(RuntimeError):
    """The runner could not be started, crashed, or answered something other than the protocol."""


def default_command() -> list[str]:
    """node packages/eval-runner/dist/cli.js; build it first with `pnpm build`."""
    return ["node", str(RUNNER_SCRIPT)]


def runner_missing_reason(command: Sequence[str] | None = None) -> str | None:
    """Why the default runner cannot run here, or None if it can."""
    if command is not None:
        return None
    if shutil.which("node") is None:
        return "node is not on PATH"
    if not RUNNER_SCRIPT.exists():
        return f"{RUNNER_SCRIPT.relative_to(REPO_ROOT)} does not exist; run `pnpm build` first"
    return None


def read_dotenv(path: Path = DOTENV_PATH) -> dict[str, str]:
    """KEY=value lines from a .env file; comments, blanks and malformed lines are skipped, and
    matching quotes around a value are removed. A missing file is an empty mapping."""
    if not path.exists():
        return {}
    values: dict[str, str] = {}
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.removeprefix("export ").partition("=")
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
            value = value[1:-1]
        values[key.strip()] = value
    return values


def runner_environment(
    environ: Mapping[str, str] | None = None, dotenv: Mapping[str, str] | None = None
) -> dict[str, str]:
    """The process environment, with the runner's variables filled in from the repo's .env where
    the environment does not set them, so `pnpm evals` works with the same .env as `pnpm dev`."""
    env = dict(os.environ if environ is None else environ)
    file_values = read_dotenv() if dotenv is None else dotenv
    for name in RUNNER_VARIABLES:
        if not env.get(name) and file_values.get(name):
            env[name] = file_values[name]
    return env


def run_cases(
    cases: Sequence[Case],
    *,
    command: Sequence[str] | None = None,
    books: Path = BOOKS_PATH,
    env: Mapping[str, str] | None = None,
    timeout: float | None = None,
) -> dict[str, Result]:
    """Asks the agent every case's question in one runner process and returns results by case id.

    Raises RunnerError if the runner fails to start, exits non-zero, times out, prints a line
    that is not a result, or does not answer every case exactly once.
    """
    if not cases:
        return {}
    argv = [*(command or default_command()), "--books", str(books)]
    requests = "".join(json.dumps({"id": case.id, "question": case.question}) + "\n" for case in cases)
    try:
        completed = subprocess.run(
            argv,
            input=requests,
            capture_output=True,
            text=True,
            encoding="utf-8",
            env=runner_environment() if env is None else dict(env),
            timeout=timeout if timeout is not None else SECONDS_PER_QUESTION * len(cases),
            check=False,
        )
    except FileNotFoundError as error:
        raise RunnerError(f"could not start the eval runner ({argv[0]}): {error}") from error
    except subprocess.TimeoutExpired as error:
        raise RunnerError(f"the eval runner took longer than {error.timeout:.0f} s") from error

    if completed.returncode != 0:
        raise RunnerError(f"the eval runner exited with {completed.returncode}:\n{_tail(completed.stderr)}")
    return _collect(cases, completed.stdout)


def _collect(cases: Sequence[Case], stdout: str) -> dict[str, Result]:
    results: dict[str, Result] = {}
    for number, line in enumerate(stdout.splitlines(), start=1):
        if not line.strip():
            continue
        try:
            result = parse_result(line)
        except ValidationError as error:
            raise RunnerError(f"line {number} of the runner's output is not a result: {line[:200]!r}") from error
        if result.id is None:
            raise RunnerError(f"the runner rejected a request: {result.error.message}")
        if result.id in results:
            raise RunnerError(f"the runner answered {result.id} twice")
        results[result.id] = result

    expected = [case.id for case in cases]
    missing = [case_id for case_id in expected if case_id not in results]
    unexpected = sorted(set(results) - set(expected))
    if missing or unexpected:
        raise RunnerError(f"results do not match the cases (missing: {missing}, unexpected: {unexpected})")
    return results


def _tail(text: str, lines: int = 20) -> str:
    return "\n".join(text.strip().splitlines()[-lines:]) or "(no output)"
