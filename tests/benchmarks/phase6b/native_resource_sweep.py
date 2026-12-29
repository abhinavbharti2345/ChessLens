"""Measure native worker and thread configurations independently of the browser path."""

import argparse
import asyncio
import hashlib
import json
import os
import sys
import time
from pathlib import Path

import chess
import chess.engine
import chess.pgn
import psutil

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[2] / "tools" / "benchmark-monitor" / "adapters"))
from telemetry import BenchmarkTelemetry

DEPTH = 18
MULTIPV = 3
TOTAL_HASH = 128
POSITIONS_PER_GAME = 24
PLANS = [(1, 1), (2, 1), (4, 1), (8, 1), (1, 2), (1, 4)]


def corpus():
    positions = []
    hashes = {}
    for fixture in sorted((HERE / "fixtures").glob("*.pgn")):
        hashes[fixture.name] = hashlib.sha256(fixture.read_bytes()).hexdigest()
        with fixture.open(encoding="utf-8") as source:
            game = chess.pgn.read_game(source)
        if game is None or game.errors:
            raise ValueError(f"Invalid fixture {fixture}")
        cases = [(ply, node.board()) for ply, node in enumerate([game, *game.mainline()])]
        legal = [(ply, board) for ply, board in cases if any(board.legal_moves)]
        indices = [round(i * (len(legal) - 1) / (POSITIONS_PER_GAME - 1))
                   for i in range(POSITIONS_PER_GAME)]
        for i in indices:
            ply, board = legal[i]
            positions.append({
                "id": f"{fixture.stem}:{ply}", "ply": ply, "fen": board.fen(),
            })
    return positions, hashes


def snapshot(procs):
    rss = cpu_s = threads = 0
    for proc in procs:
        with proc.oneshot():
            rss += proc.memory_info().rss
            cpu = proc.cpu_times()
            cpu_s += cpu.user + cpu.system
            threads += proc.num_threads()
    return rss, cpu_s, threads


async def close_engine(transport, engine):
    try:
        await asyncio.wait_for(engine.quit(), 2)
    except (TimeoutError, chess.engine.EngineError, OSError):
        transport.close()


async def run_plan(binary, cases, workers, threads, repeat, telemetry):
    variant = f"{workers}x{threads}"
    hash_mb = TOTAL_HASH // workers
    config = {"workers": workers, "threads": threads, "total_threads": workers * threads,
              "hash_mb": hash_mb, "total_hash_mb": TOTAL_HASH, "depth": DEPTH, "multipv": MULTIPV}
    stage = f"{variant} repeat {repeat}"
    telemetry.stage_start(stage, config=config)
    opened = []
    samples = []
    rows = []
    try:
        init = time.perf_counter()
        for _ in range(workers):
            transport, engine = await asyncio.wait_for(chess.engine.popen_uci([str(binary)]), 10)
            opened.append((transport, engine))
            await engine.configure({"Threads": threads, "Hash": hash_mb})
            await engine.ping()
            telemetry.emit("component_done", component="stockfish", variant=variant, status="idle",
                           message="Native worker initialized", extra={"pid": transport.get_pid()})
        startup_s = time.perf_counter() - init
        procs = [psutil.Process(transport.get_pid()) for transport, _ in opened]

        async def work(transport, engine, assigned):
            for case in assigned:
                context = {"case_id": case["id"], "fen": case["fen"], "variant": variant, "repeat": repeat}
                telemetry.case_start(**context)
                board = chess.Board(case["fen"])
                begin = time.perf_counter()
                async with asyncio.timeout(120):
                    analysis = await engine.analysis(board, chess.engine.Limit(depth=DEPTH), multipv=MULTIPV)
                    telemetry.emit("component_start", **context, from_component="orchestrator",
                                   to_component="stockfish", component="stockfish", status="active",
                                   message="Native worker received UCI search",
                                   extra={"pid": transport.get_pid()})
                    first_pv = None
                    async for info in analysis:
                        if first_pv is None and "score" in info and info.get("pv"):
                            first_pv = 1_000 * (time.perf_counter() - begin)
                    best = await analysis.wait()
                elapsed = 1_000 * (time.perf_counter() - begin)
                top = analysis.multipv[0]
                if top.get("depth") != DEPTH or best.move not in board.legal_moves:
                    raise ValueError(f"Incomplete search at {case['id']} in {variant}")
                metrics = {"latency_ms": elapsed, "first_pv_ms": first_pv,
                           "nps": top.get("nps"), "nodes": top.get("nodes"), "depth": top["depth"]}
                rows.append({"id": case["id"], "pid": transport.get_pid(),
                             "best_uci": best.move.uci(), **metrics})
                telemetry.case_done(**context, metrics=metrics)

        assignments = [cases[len(cases) * idx // workers:len(cases) * (idx + 1) // workers]
                       for idx in range(workers)]
        baseline = snapshot(procs)

        async def capture():
            while True:
                samples.append(snapshot(procs))
                await asyncio.sleep(0.2)

        monitor = asyncio.create_task(capture())
        start = time.perf_counter()
        try:
            async with asyncio.TaskGroup() as group:
                for (transport, engine), assigned in zip(opened, assignments, strict=True):
                    group.create_task(work(transport, engine, assigned))
            wall_s = time.perf_counter() - start
        finally:
            monitor.cancel()
            await asyncio.gather(monitor, return_exceptions=True)
        final = snapshot(procs)
        samples.append(final)
        metrics = {"elapsed_ms": 1_000 * wall_s, "positions_per_second": len(rows) / wall_s,
                   "engine_cpu_s": final[1] - baseline[1], "peak_rss_bytes": max(s[0] for s in samples),
                   "peak_os_threads": max(s[2] for s in samples)}
        telemetry.emit("component_done", component="stockfish", variant=variant, status="idle",
                       message="Native stage searches finished", metrics=metrics)
        telemetry.stage_done(stage, metrics=metrics)
        return {"config": config, "variant": variant, "repeat": repeat, "setup_s": startup_s,
                "idle_rss_bytes": baseline[0], "samples": len(samples), **metrics,
                "rows": sorted(rows, key=lambda row: row["id"])}
    finally:
        await asyncio.gather(*(close_engine(transport, engine) for transport, engine in opened))


async def main(binary, output, telemetry_file):
    cases, hashes = corpus()
    telemetry = BenchmarkTelemetry("Native Stockfish resource sweep", benchmark_type="stockfish",
                                   phase="Phase 6B", total=len(cases) * len(PLANS) * 2,
                                   output_file=telemetry_file,
                                   agent=os.environ.get("CHESSLENS_BENCHMARK_AGENT", "Codex"))
    telemetry.run_start(config={"depth": DEPTH, "multipv": MULTIPV, "total_hash_mb": TOTAL_HASH})
    results = {"attribution": telemetry.attribution(), "binary_sha256": hashlib.sha256(binary.read_bytes()).hexdigest(),
               "fixture_sha256": hashes, "cases": cases, "plans": []}
    try:
        for repeat, order in [(1, PLANS), (2, list(reversed(PLANS)))]:
            for workers, threads in order:
                results["plans"].append(await run_plan(binary, cases, workers, threads, repeat, telemetry))
                output.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
    except BaseException as exc:
        telemetry.error(f"Native worker sweep stopped: {exc}")
        telemetry.run_cancelled(message="Native resource sweep did not finish")
        raise
    telemetry.run_done()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("telemetry", type=Path)
    args = parser.parse_args()
    if args.output.exists() or args.telemetry.exists():
        parser.error("Use new output paths for each run")
    asyncio.run(main(args.binary.resolve(strict=True), args.output, args.telemetry))
