"""Archive completed runs losslessly and regenerate the verified summary."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path

from summarize import compare_profiles, corpus, summarize


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("categories", nargs="+")
    args = parser.parse_args()
    destination = args.destination
    destination.mkdir(parents=True, exist_ok=False)
    games = corpus()
    results = {}
    for category in args.categories:
        folder = args.source / category
        target = destination / category
        target.mkdir()
        for stem in ("reviews", "events", "samples"):
            raw = (folder / (stem + ".jsonl")).read_bytes()
            compressed = gzip.compress(raw, compresslevel=6, mtime=0)
            assert gzip.decompress(compressed) == raw
            (target / (stem + ".jsonl.gz")).write_bytes(compressed)
        results[category] = summarize(target, games)
    if "balanced" in results and "performance" in results:
        results["performance"]["vs_balanced"] = compare_profiles(destination / "balanced", destination / "performance")
    (destination / "summary.json").write_bytes((json.dumps(results, indent=2) + "\n").encode())
    manifest = []
    for path in sorted(destination.rglob("*")):
        if path.is_file():
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            manifest.append(digest + "  " + path.relative_to(destination).as_posix())
    (destination / "SHA256SUMS").write_bytes(("\n".join(manifest) + "\n").encode())


if __name__ == "__main__":
    main()
