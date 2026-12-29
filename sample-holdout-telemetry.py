import json
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "holdout-telemetry.jsonl"
URL = "http://127.0.0.1:8766/api/snapshot"
END = time.monotonic() + 1200

while time.monotonic() < END:
    try:
        with urlopen(URL, timeout=10) as response:
            snap = json.load(response)
        row = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "agent": "Codex",
            "run_id": "holdout-20261229T073358Z",
            "system": snap.get("system"),
            "gpu": snap.get("gpu"),
            "ollama": snap.get("ollama"),
            "process_totals": snap.get("process_totals"),
        }
        with OUT.open("a", encoding="utf-8") as stream:
            stream.write(json.dumps(row, separators=(",", ":")) + "\n")
    except Exception as exc:
        with OUT.open("a", encoding="utf-8") as stream:
            stream.write(json.dumps({"ts": datetime.now(timezone.utc).isoformat(), "error": str(exc)}) + "\n")
    time.sleep(5)
