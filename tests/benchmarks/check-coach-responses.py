"""
Automated AI Coach Reliability Check Script.
Validates Coach Markdown responses against Stockfish ground truth without Markdown bolding false positives.
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "apps" / "api"))

from app.services.ai.coach_checker import check_coach_response  # noqa: E402


def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: check-coach-responses.py <cases-with-responses.json>")
        return 1

    path = Path(sys.argv[1])
    entries = json.loads(path.read_text(encoding="utf-8"))
    failures = 0
    for idx, entry in enumerate(entries, start=1):
        errs = check_coach_response(entry["case"], entry.get("llm_ctx"), entry["response"])
        if errs:
            failures += 1
            print(f"[FAIL] Entry {idx}: {errs}")
    print(f"Checked {len(entries)} entries with {failures} failure(s).")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
