"""Preserve the original telemetry and the independently validated games."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path

from summarize import read, summarize


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("games", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("traces", nargs="+", type=Path)
    args = parser.parse_args()
    report = summarize(read(args.games))
    traces = []
    for trace in args.traces:
        events = read(trace)
        assert events[0]["attribution"]["agent"] == "Codex"
        assert events[-1]["event"] == "run_done"
        traces.append({"run": events[0]["run_id"], "source": events[0]["attribution"],
                       "counts": events[-1]["counts"]})
    report["traces"] = traces
    root = args.destination
    root.mkdir(parents=True, exist_ok=False)
    for path in [args.games, *args.traces]:
        data = path.read_bytes()
        compressed = gzip.compress(data, mtime=0)
        assert gzip.decompress(compressed) == data
        (root / (path.name + ".gz")).write_bytes(compressed)
    (root / "summary.json").write_bytes((json.dumps(report, indent=2) + "\n").encode())
    checksums = [hashlib.sha256(p.read_bytes()).hexdigest() + "  " + p.name for p in sorted(root.iterdir())]
    (root / "SHA256SUMS").write_bytes(("\n".join(checksums) + "\n").encode())


if __name__ == "__main__":
    main()
