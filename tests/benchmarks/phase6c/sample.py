"""Sample the isolated Chrome tree and the native PIDs registered by SSE."""
import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import psutil

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "phase6b"))
from sample_processes import sample


def monitor(telemetry, samples, child):
    offset = 0
    processes = {}
    chrome = case = None
    native = set()
    psutil.cpu_percent()
    with samples.open("x", encoding="utf-8") as output:
        while child.poll() is None:
            if telemetry.exists():
                with telemetry.open("rb") as stream:
                    stream.seek(offset)
                    for line in stream:
                        if not line.endswith(b"\n"):
                            break
                        offset += len(line)
                        event = json.loads(line)
                        key = event["event"], event.get("component")
                        if key == ("component_start", "orchestrator"):
                            chrome = event["pid"]
                        elif key[0] == "case_start":
                            case = event["case_id"]
                            native.clear()
                        elif key[0] == "case_done":
                            case = None
                        elif key == ("component_start", "stockfish") and event.get("pid"):
                            native.add(event["pid"])
            if case is not None:
                workers = [proc for pid in sorted(native) for proc in sample(pid, False, processes) or []]
                row = {"caseId": case, "unix": time.time(), "systemPct": psutil.cpu_percent(),
                       "available": psutil.virtual_memory().available,
                       "chrome": sample(chrome, True, processes), "native": workers}
                output.write(json.dumps(row, separators=(",", ":")) + "\n")
                output.flush()
            time.sleep(0.4)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("category", choices=("controlled", "balanced", "performance"))
    parser.add_argument("output", type=Path)
    parser.add_argument("chrome")
    parser.add_argument("origin")
    parser.add_argument("--workers", type=int, default=2)
    args = parser.parse_args()
    directory = args.output.resolve()
    directory.mkdir(parents=True, exist_ok=False)
    telemetry = directory / "events.jsonl"
    runs = Path(__file__).resolve().parents[3] / "tools/benchmark-monitor/runs"
    runs.mkdir(parents=True, exist_ok=True)
    telemetry.touch(exist_ok=False)
    os.link(telemetry, runs / f"phase6c-{args.category}-{time.time_ns()}.jsonl")
    runner = Path(__file__).with_name("review.mjs")
    child = subprocess.Popen(["node", str(runner), args.chrome, args.origin, args.category,
                              str(directory / "reviews.jsonl"), str(args.workers)], env={
        **os.environ, "CHESSLENS_TELEMETRY_FILE": str(telemetry), "CHESSLENS_BENCHMARK_AGENT": "Codex",
    })
    try:
        monitor(telemetry, directory / "samples.jsonl", child)
    finally:
        if child.poll() is None:
            child.terminate()
    return child.wait()


if __name__ == "__main__":
    sys.exit(main())
