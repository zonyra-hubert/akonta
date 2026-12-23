"""Stands in for packages/eval-runner in tests: speaks the same protocol without Node or Claude.

FAKE_RUNNER_MODE picks the behaviour: answer (default), crash, garbage, skip, duplicate, env.
"""

import json
import os
import sys


def answer(request: dict, text: str) -> str:
    return json.dumps(
        {
            "id": request["id"],
            "ok": True,
            "answer": text,
            "stopReason": "answered",
            "steps": 1,
            "corrections": 0,
            "unsupportedFigures": [],
            "toolCalls": [],
            "usage": {"inputTokens": 1, "outputTokens": 1},
            "durationMs": 1,
        }
    )


def main() -> int:
    mode = os.environ.get("FAKE_RUNNER_MODE", "answer")
    assert sys.argv[1] == "--books" and sys.argv[2].endswith(".json"), sys.argv
    if mode == "crash":
        print("ANTHROPIC_API_KEY is required to run the evals", file=sys.stderr)
        return 2
    requests = [json.loads(line) for line in sys.stdin if line.strip()]
    for index, request in enumerate(requests):
        if mode == "garbage":
            print("[eval-runner] not a result")
        elif mode == "skip" and index == len(requests) - 1:
            continue
        elif mode == "env":
            print(answer(request, os.environ.get("ANTHROPIC_MODEL", "unset")))
        else:
            print(answer(request, f"echo: {request['question']}"))
            if mode == "duplicate":
                print(answer(request, "again"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
