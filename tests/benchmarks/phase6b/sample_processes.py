"""Run the paired browser workload and sample only the processes it registered."""

import argparse
import json
import os
import subprocess
import time
from pathlib import Path

import psutil


def sample(root_pid, children, previous):
    if root_pid is None:
        return None
    try:
        root = previous.get(root_pid) or psutil.Process(root_pid)
        processes = [root, *root.children(recursive=True)] if children else [root]
    except psutil.Error:
        return None

    rows = []
    for proc in processes:
        try:
            proc = previous.setdefault(proc.pid, proc)
            with proc.oneshot():
                times = proc.cpu_times()
                rows.append({
                    "pid": proc.pid,
                    "cpu_s": times.user + times.system,
                    "rss_bytes": proc.memory_info().rss,
                    "threads": proc.num_threads(),
                })
        except psutil.Error:
            continue
    return rows or None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("telemetry", type=Path)
    parser.add_argument("samples", type=Path)
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    command = args.command
    if command and command[0] == "--":
        command = command[1:]
    if args.telemetry.exists() or args.samples.exists():
        parser.error("Use new output paths for each run")
    args.samples.parent.mkdir(parents=True, exist_ok=True)
    child = subprocess.Popen(command, env={
        **os.environ,
        "CHESSLENS_TELEMETRY_FILE": str(args.telemetry.resolve()),
        "CHESSLENS_BENCHMARK_AGENT": "Codex",
    })
    browser_pid = native_pid = stage = None
    offset = 0
    processes = {}
    try:
        with args.samples.open("x", encoding="utf-8") as output:
            while child.poll() is None:
                if args.telemetry.exists():
                    with args.telemetry.open("rb") as events:
                        events.seek(offset)
                        for line in events:
                            if not line.endswith(b"\n"):
                                break
                            offset += len(line)
                            event = json.loads(line)
                            match event["event"], event.get("component"):
                                case "component_start", "orchestrator":
                                    browser_pid = event.get("pid")
                                case "component_start", "stockfish" if event.get("variant") == "native":
                                    native_pid = event.get("pid")
                                case "stage_start", _:
                                    stage = event.get("stage")
                                case "stage_done", _:
                                    stage = None
                native = sample(native_pid, False, processes)
                api = None
                if native:
                    try:
                        api = sample(processes[native_pid].ppid(), False, processes)
                    except psutil.Error:
                        pass
                row = {
                    "unix_s": time.time(), "monotonic_s": time.monotonic(), "stage": stage,
                    "chrome": sample(browser_pid, True, processes), "stockfish": native, "api": api,
                }
                output.write(json.dumps(row, separators=(",", ":")) + "\n")
                output.flush()
                time.sleep(0.5)
    finally:
        if child.poll() is None:
            child.terminate()
    return child.wait()


if __name__ == "__main__":
    raise SystemExit(main())
