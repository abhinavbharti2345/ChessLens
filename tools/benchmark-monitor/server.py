from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parents[2]
BENCH = ROOT / "tests" / "benchmarks"
RESULTS = BENCH / "coach_benchmark_results.json"
EVENTS = Path(__file__).resolve().parent / "events.jsonl"
RUNS_DIR = Path(__file__).resolve().parent / "runs"
PORT = int(os.environ.get("CHESSLENS_MONITOR_PORT", "8765"))
POLL_SECONDS = 2.0
MODELS = ("qwen3:8b", "qwen3.5:9b")

try:
    import psutil
except ImportError:
    psutil = None

try:
    import pynvml
except ImportError:
    pynvml = None


def safe_results() -> tuple[dict[str, Any] | None, str | None, float | None]:
    try:
        stat = RESULTS.stat()
        raw = RESULTS.read_text(encoding="utf-8")
        return json.loads(raw), None, stat.st_mtime
    except FileNotFoundError:
        return None, "Results file not found", None
    except (OSError, json.JSONDecodeError) as exc:
        return None, f"Results file is being updated or is unreadable: {exc}", None


_PROC_CACHE: dict[tuple[int, float], Any] = {}
_CLASS_CACHE: dict[tuple[int, float], tuple[str, bool, str | None] | None] = {}
_SELF_PID = os.getpid()
_ROOT_NORM = str(ROOT).replace("\\", "/").lower()


def _is_repo_path(text: str) -> bool:
    norm = text.replace("\\", "/").lower()
    return _ROOT_NORM in norm or "chess analyzer" in norm or "chesslens" in norm


def _is_candidate_name(name_l: str) -> bool:
    return (
        name_l == "chesslens.exe"
        or name_l.startswith("ollama")
        or "stockfish" in name_l
        or name_l in ("node.exe", "node")
        or name_l.startswith("python")
        or name_l.startswith("uvicorn")
        or "llama-server" in name_l
        or any(b in name_l for b in ("chrome", "msedge", "chromium", "firefox"))
    )


def _safe_proc_details(proc_obj: Any) -> tuple[str, str, str]:
    exe = ""
    cmd = ""
    try:
        exe = proc_obj.exe() or ""
    except Exception:
        pass
    try:
        cmd = " ".join(proc_obj.cmdline() or [])
    except Exception:
        pass
    return exe, cmd[:260], cmd.lower()


def _classify_root(
    pid: int,
    name_l: str,
    registered_pids: set[int],
    proc_obj: Any,
) -> tuple[tuple[str, bool, str | None] | None, str, str]:
    """Return (classification, exe, cmd) where classification is (group, shared, shared_note) or None."""
    if pid == _SELF_PID:
        return None, "", ""
    if pid in registered_pids:
        exe, cmd, cmd_l = _safe_proc_details(proc_obj)
        if "coach" in cmd_l:
            return ("AI Coach", False, None), exe, cmd
        if "stockfish" in cmd_l:
            return ("Stockfish", False, None), exe, cmd
        return ("Benchmark Runner", False, None), exe, cmd
    if not _is_candidate_name(name_l):
        return None, "", ""

    exe, cmd, cmd_l = _safe_proc_details(proc_obj)
    exe_l = exe.lower()

    if name_l == "chesslens.exe" or "chesslens.exe" in exe_l:
        return ("Frontend", False, None), exe, cmd
    if name_l.startswith("ollama") or "\\ollama\\" in exe_l or "/ollama/" in exe_l:
        return ("AI Coach", True, "Shared Ollama runtime (may serve non-ChessLens requests)"), exe, cmd
    if "stockfish" in name_l or "stockfish" in exe_l or "stockfish" in cmd_l:
        return ("Stockfish", False, None), exe, cmd

    is_node = name_l in ("node.exe", "node")
    is_python = name_l.startswith("python") or name_l.startswith("uvicorn")
    is_browser = any(b in name_l for b in ("chrome", "msedge", "chromium", "firefox"))

    if is_node or is_python:
        in_repo = _is_repo_path(cmd) or _is_repo_path(exe_l)
        if not in_repo and cmd_l and any(k in cmd_l for k in ("uvicorn", "fastapi", "vite", "benchmark", "prepare-holdout", "calibrate-bot", "probe-sub1320", "run-ts.mjs", "stockfish-bg-load")):
            try:
                in_repo = _is_repo_path(proc_obj.cwd())
            except Exception:
                in_repo = False
        if not in_repo:
            return None, exe, cmd
        if "uvicorn" in cmd_l or "fastapi" in cmd_l or "apps/api" in cmd_l.replace("\\", "/"):
            return ("Backend", False, None), exe, cmd
        if "vite" in cmd_l or "apps/web" in cmd_l.replace("\\", "/"):
            return ("Frontend", False, None), exe, cmd
        if any(k in cmd_l for k in ("benchmark", "prepare-holdout", "calibrate-bot", "probe-sub1320", "run-ts.mjs", "stockfish-bg-load")):
            return ("Benchmark Runner", False, None), exe, cmd
        return None, exe, cmd

    if is_browser:
        has_auto_flag = any(f in cmd_l for f in ("--remote-debugging-", "--headless", "--user-data-dir", "playwright", "puppeteer"))
        if has_auto_flag and (_is_repo_path(cmd) or "playwright" in cmd_l or "127.0.0.1:5173" in cmd_l or "localhost:5173" in cmd_l):
            return ("Frontend", False, None), exe, cmd
        return None, exe, cmd

    return None, exe, cmd


def _sample_proc_metrics(proc_obj: Any, is_new: bool, pid: int, gpu_map: dict[int, float | None]) -> tuple[float, float, float | None]:
    cpu_pct = 0.0
    try:
        val = proc_obj.cpu_percent(interval=None)
        if not is_new:
            cpu_pct = round(float(val), 1)
    except Exception:
        pass
    rss_mb = 0.0
    try:
        mem = proc_obj.memory_info()
        if mem:
            rss_mb = round(mem.rss / (1024 * 1024), 1)
    except Exception:
        pass
    return cpu_pct, rss_mb, gpu_map.get(pid)


def collect_processes(registered_pids: set[int] | None = None, gpu_by_pid: dict[int, float | None] | None = None) -> list[dict[str, Any]]:
    if psutil is None:
        return []
    reg = registered_pids or set()
    gpu_map = gpu_by_pid or {}
    nodes: dict[int, dict[str, Any]] = {}
    children_by_ppid: dict[int, list[int]] = {}
    active_keys: set[tuple[int, float]] = set()

    for proc in psutil.process_iter(("pid", "ppid", "name")):
        try:
            info = proc.info
            pid = int(info["pid"])
            ppid = int(info.get("ppid") or 0)
            name = info.get("name") or ""
            name_l = name.lower()
            is_cand = pid in reg or _is_candidate_name(name_l)
            ctime = 0.0
            status = "unknown"
            if is_cand:
                try:
                    ctime = float(proc.create_time() or 0.0)
                except Exception:
                    ctime = 0.0
            key = (pid, ctime)
            active_keys.add(key)
            is_new = key not in _PROC_CACHE
            cached_proc = _PROC_CACHE.setdefault(key, proc)
            nodes[pid] = {
                "pid": pid,
                "ppid": ppid,
                "key": key,
                "is_new": is_new,
                "name": name,
                "status": status,
                "started_at": datetime.fromtimestamp(ctime, timezone.utc).isoformat() if ctime else None,
                "_proc": cached_proc,
            }
            children_by_ppid.setdefault(ppid, []).append(pid)
        except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
            continue

    for stale in [k for k in _PROC_CACHE if k not in active_keys]:
        _PROC_CACHE.pop(stale, None)
        _CLASS_CACHE.pop(stale, None)

    matched_roots: dict[int, tuple[str, bool, str | None]] = {}
    details_cache: dict[int, tuple[str, str]] = {}
    for pid, node in nodes.items():
        key = node["key"]
        if key in _CLASS_CACHE and pid not in reg:
            res = _CLASS_CACHE[key]
        else:
            res, exe, cmd = _classify_root(pid, node["name"].lower(), reg, node["_proc"])
            _CLASS_CACHE[key] = res
            if res is not None:
                details_cache[pid] = (exe, cmd)
        if res is not None:
            matched_roots[pid] = res

    top_roots = [pid for pid in matched_roots if nodes[pid]["ppid"] not in matched_roots]
    visited_all: set[int] = set()
    result: list[dict[str, Any]] = []

    def gather_descendants(root_pid: int) -> list[dict[str, Any]]:
        desc: list[dict[str, Any]] = []
        queue = list(children_by_ppid.get(root_pid, []))
        while queue:
            cid = queue.pop(0)
            if cid in visited_all or cid == _SELF_PID or cid not in nodes:
                continue
            visited_all.add(cid)
            cnode = nodes[cid]
            _, cmd, _ = _safe_proc_details(cnode["_proc"])
            cpu_pct, rss_mb, vram = _sample_proc_metrics(cnode["_proc"], cnode["is_new"], cid, gpu_map)
            try:
                cstatus = cnode["_proc"].status()
            except Exception:
                cstatus = "unknown"
            desc.append({
                "pid": cid,
                "ppid": cnode["ppid"],
                "name": cnode["name"],
                "command": cmd,
                "cpu_pct": cpu_pct,
                "rss_mb": rss_mb,
                "gpu_vram_mb": vram,
                "status": cstatus,
                "started_at": cnode["started_at"],
            })
            queue.extend(children_by_ppid.get(cid, []))
        return desc

    for pid in top_roots:
        if pid in visited_all:
            continue
        visited_all.add(pid)
        group, shared, shared_note = matched_roots[pid]
        node = nodes[pid]
        if pid in details_cache:
            _, cmd = details_cache[pid]
        else:
            _, cmd, _ = _safe_proc_details(node["_proc"])
        cpu_pct, rss_mb, vram = _sample_proc_metrics(node["_proc"], node["is_new"], pid, gpu_map)
        try:
            rstatus = node["_proc"].status()
        except Exception:
            rstatus = "unknown"
        children = gather_descendants(pid)
        result.append({
            "pid": pid,
            "ppid": node["ppid"],
            "name": node["name"],
            "command": cmd,
            "group": group,
            "shared": shared,
            "shared_note": shared_note,
            "cpu_pct": cpu_pct,
            "rss_mb": rss_mb,
            "gpu_vram_mb": vram,
            "status": rstatus,
            "started_at": node["started_at"],
            "children": children,
        })

    group_order = {"Benchmark Runner": 0, "Stockfish": 1, "AI Coach": 2, "Backend": 3, "Frontend": 4}
    result.sort(key=lambda r: (group_order.get(r["group"], 9), r["name"].lower(), r["pid"]))
    return result


def gpu_snapshot() -> dict[str, Any]:
    if pynvml is not None:
        try:
            pynvml.nvmlInit()
            handle = pynvml.nvmlDeviceGetHandleByIndex(0)
            mem = pynvml.nvmlDeviceGetMemoryInfo(handle)
            util = pynvml.nvmlDeviceGetUtilizationRates(handle)
            raw_name = pynvml.nvmlDeviceGetName(handle)
            gpu_name = raw_name.decode(errors="replace") if isinstance(raw_name, bytes) else str(raw_name)
            data: dict[str, Any] = {
                "available": True,
                "name": gpu_name,
                "gpu_pct": util.gpu,
                "memory_pct": round(mem.used * 100 / mem.total, 1),
                "vram_used_mb": round(mem.used / 1048576, 1),
                "vram_total_mb": round(mem.total / 1048576, 1),
            }
            for key, getter in (
                ("temperature_c", lambda: pynvml.nvmlDeviceGetTemperature(handle, pynvml.NVML_TEMPERATURE_GPU)),
                ("power_w", lambda: pynvml.nvmlDeviceGetPowerUsage(handle) / 1000),
                ("clock_mhz", lambda: pynvml.nvmlDeviceGetClockInfo(handle, pynvml.NVML_CLOCK_GRAPHICS)),
            ):
                try:
                    data[key] = round(getter(), 1)
                except Exception:
                    data[key] = None
            procs: list[dict[str, Any]] = []
            for getter in (
                getattr(pynvml, "nvmlDeviceGetComputeRunningProcesses", None),
                getattr(pynvml, "nvmlDeviceGetGraphicsRunningProcesses", None),
            ):
                if getter:
                    try:
                        for p in getter(handle):
                            procs.append({
                                "pid": p.pid,
                                "used_vram_mb": round(p.usedGpuMemory / 1048576, 1) if p.usedGpuMemory not in (-1, None) else None,
                            })
                    except Exception:
                        pass
            data["processes"] = procs
            return data
        except Exception as exc:
            return {"available": False, "reason": f"NVML unavailable: {exc}"}
        finally:
            try:
                pynvml.nvmlShutdown()
            except Exception:
                pass
    return {"available": False, "reason": "Install requirements.txt to enable NVML GPU telemetry"}


def ollama_ps() -> dict[str, Any]:
    try:
        cp = subprocess.run(
            ["ollama", "ps"],
            capture_output=True,
            text=True,
            timeout=2,
            check=False,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        return {"available": cp.returncode == 0, "raw": cp.stdout.strip()[:1200], "error": cp.stderr.strip()[:240] if cp.returncode else None}
    except (OSError, subprocess.TimeoutExpired) as exc:
        return {"available": False, "raw": "", "error": str(exc)}


def flatten_runs(doc: dict[str, Any], section: str, model: str) -> list[dict[str, Any]]:
    value = doc.get(section, {})
    if section == "cold_start":
        item = value.get(model, {}).get("run")
        return [item] if isinstance(item, dict) else []
    return value.get(model, []) if isinstance(value.get(model, []), list) else []


def build_benchmark(doc: dict[str, Any] | None, processes: list[dict[str, Any]]) -> dict[str, Any]:
    per_model: dict[str, Any] = {}
    completed = passed = failed = 0
    stage = "waiting for first saved result"
    current_model = None
    active = any("benchmark-coach-models.py" in p["command"] for p in processes)
    if doc:
        ncases = int(doc.get("dataset_count") or 52)
        planned_by_model = {"cold": 1, "warm": ncases * 3, "think": 10, "stockfish": 20}
        for model in MODELS:
            parts = {
                "cold": flatten_runs(doc, "cold_start", model),
                "warm": flatten_runs(doc, "warm_52x3_runs", model),
                "think": flatten_runs(doc, "think_10_runs", model),
                "stockfish": flatten_runs(doc, "stockfish_active_20_runs", model),
            }
            done = sum(len(v) for v in parts.values())
            bad = sum(bool(r.get("errors") or r.get("markdown_issues")) for group in parts.values() for r in group)
            per_model[model] = {
                "completed": done,
                "total": sum(planned_by_model.values()),
                "passed": done - bad,
                "failed": bad,
                "pending": max(0, sum(planned_by_model.values()) - done),
                "parts": {k: len(v) for k, v in parts.items()},
            }
            completed += done
            failed += bad
            passed += done - bad
        expected = 2 + (ncases * 3 * 2) + 20 + 40
        names = ("cold_start", "warm_52x3_runs", "think_10_runs", "stockfish_active_20_runs")
        counts = [sum(len(flatten_runs(doc, key, m)) for m in MODELS) for key in names]
        if counts[0] < 2:
            stage = "cold start"
        elif counts[1] < ncases * 3 * 2:
            stage = "warm inference (52 × 3)"
        elif counts[2] < 20:
            stage = "thinking mode"
        elif counts[3] < 40:
            stage = "Stockfish active"
        else:
            stage = "complete"
        if active and stage == "complete":
            stage = "benchmark process still present; saved phases complete"
        if active:
            current_model = next((m for m in MODELS if per_model[m]["pending"] > 0), None)
        return {
            "active_process_seen": active,
            "stage": stage,
            "current_model": current_model,
            "completed": completed,
            "total": expected,
            "pending": max(0, expected - completed),
            "passed": passed,
            "failed": failed,
            "skipped": None,
            "progress_pct": round(completed * 100 / expected, 1) if expected else 0,
            "per_model": per_model,
            "exact_live_case_available": False,
            "note": "Counts include only inferences saved to coach_benchmark_results.json. The legacy runner writes at stage/block checkpoints.",
        }
    return {
        "active_process_seen": active,
        "stage": stage,
        "current_model": None,
        "completed": 0,
        "total": 374,
        "pending": 374,
        "passed": 0,
        "failed": 0,
        "skipped": None,
        "progress_pct": 0,
        "per_model": {},
        "exact_live_case_available": False,
        "note": "Waiting for a readable results file; no progress is inferred.",
    }


def summary_from_saved(doc: dict[str, Any] | None) -> dict[str, Any]:
    result: dict[str, Any] = {}
    if not doc:
        return result
    for model in MODELS:
        runs = flatten_runs(doc, "warm_52x3_runs", model)
        if runs:
            totals = [float(x["total_s"]) for x in runs if isinstance(x.get("total_s"), (int, float))]
            ttfts = [float(x["ttft_s"]) for x in runs if isinstance(x.get("ttft_s"), (int, float))]
            result[model] = {
                "latest": runs[-1],
                "recent": runs[-8:],
                "avg_total_s": round(sum(totals) / len(totals), 3) if totals else None,
                "avg_ttft_s": round(sum(ttfts) / len(ttfts), 3) if ttfts else None,
                "max_total_s": max(totals) if totals else None,
            }
    return result


def _parse_iso(ts: str | None) -> float | None:
    if not ts:
        return None
    try:
        return datetime.fromisoformat(ts.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def _read_jsonl(path: Path) -> list[dict[str, Any]]:
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except (FileNotFoundError, OSError):
        return []
    parsed: list[dict[str, Any]] = []
    for line in lines:
        if not line.strip():
            continue
        try:
            item = json.loads(line)
            if isinstance(item, dict) and item.get("v") in (1, 2) and item.get("event_id") and item.get("ts"):
                parsed.append(item)
        except json.JSONDecodeError:
            continue
    return parsed


def _summarize_events(events: list[dict[str, Any]], source_file: str) -> dict[str, Any] | None:
    if not events:
        return None
    first = events[0]
    last = events[-1]
    run_id = str(first.get("run_id") or Path(source_file).stem)
    benchmark = str(first.get("benchmark") or "Structured Benchmark")
    benchmark_type = str(first.get("benchmark_type") or "custom")
    phase = first.get("phase")
    stage = str(first.get("stage") or "initializing")
    started_at = str(first.get("ts"))
    ended_at: str | None = None
    status = "running"
    config: dict[str, Any] = {}
    position: dict[str, Any] | None = None
    live_metrics: dict[str, Any] = {}
    active_case: dict[str, Any] | None = None
    per_variant: dict[str, dict[str, Any]] = {}
    recent_results: list[dict[str, Any]] = []
    latest_counts = {"total": 0, "completed": 0, "passed": 0, "failed": 0, "skipped": 0, "pending": 0}
    counts_seen: set[str] = set()
    seen_outcomes: dict[tuple[str, str, str, str], str] = {}
    attribution: dict[str, Any] = {
        "agent": "Unknown",
        "agent_session_id": None,
        "run_id": run_id,
        "git_branch": None,
        "git_commit": None,
        "working_dir": None,
        "started_at": started_at,
        "script_name": None,
        "pid": None,
        "ppid": None,
    }

    for ev in events:
        if isinstance(ev.get("attribution"), dict):
            for k, v in ev["attribution"].items():
                if v is not None and v != "":
                    attribution[k] = v
        for k in ("pid", "ppid", "agent", "agent_session_id", "git_branch", "git_commit", "working_dir", "script_name"):
            if ev.get(k) is not None and ev.get(k) != "" and not attribution.get(k):
                attribution[k] = ev[k]
        if not attribution.get("agent"):
            attribution["agent"] = "Unknown"
        if ev.get("phase"):
            phase = ev.get("phase")
        if ev.get("stage"):
            stage = str(ev["stage"])
        if isinstance(ev.get("config"), dict):
            config.update(ev["config"])
        if isinstance(ev.get("position"), dict):
            position = ev["position"]
        if isinstance(ev.get("metrics"), dict):
            live_metrics.update(ev["metrics"])
        if isinstance(ev.get("counts"), dict):
            for k in latest_counts:
                if isinstance(ev["counts"].get(k), int):
                    latest_counts[k] = ev["counts"][k]
                    counts_seen.add(k)

        ev_name = ev.get("event")
        variant = str(ev.get("variant") or ev.get("model") or "default")
        if ev_name in ("case_start", "inference_start"):
            active_case = {
                "case_id": ev.get("case_id", (ev.get("position") or {}).get("id")),
                "case_label": ev.get("case_label", (ev.get("position") or {}).get("label")),
                "variant": variant if variant != "default" else None,
                "repeat": ev.get("repeat"),
                "total_repeats": ev.get("total_repeats"),
                "stage": stage,
            }
        elif ev_name in ("case_done", "case_skipped", "inference_complete", "inference_failed", "inference_skipped"):
            if ev_name in ("case_skipped", "inference_skipped"):
                outcome = "skipped"
            elif ev_name in ("inference_failed",):
                outcome = "failed"
            else:
                outcome = str(ev.get("outcome") or ("completed" if ev_name == "inference_complete" else "passed"))
            case_id = ev.get("case_id", (ev.get("position") or {}).get("id"))
            repeat = ev.get("repeat")
            key = (stage, variant, str(case_id if case_id is not None else ev.get("event_id", "")), str(repeat if repeat is not None else ev.get("event_id", "")))
            seen_outcomes[key] = outcome
            bucket = per_variant.setdefault(variant, {
                "completed": 0, "passed": 0, "failed": 0, "skipped": 0,
                "_outcome_observed": False, "_latencies": [], "_ttfts": [], "_nps": [], "_tps": [],
            })
            bucket["completed"] += 1
            if outcome in ("passed", "failed", "skipped"):
                bucket["_outcome_observed"] = True
                bucket[outcome] += 1
            m = ev.get("metrics") or {}
            latency_ms = m.get("latency_ms") if isinstance(m.get("latency_ms"), (int, float)) else (m.get("latency_s") * 1000 if isinstance(m.get("latency_s"), (int, float)) else None)
            ttft_ms = m.get("ttft_ms") if isinstance(m.get("ttft_ms"), (int, float)) else (m.get("ttft_s") * 1000 if isinstance(m.get("ttft_s"), (int, float)) else None)
            tps = m.get("tps") if isinstance(m.get("tps"), (int, float)) else m.get("tokens_per_second")
            if isinstance(latency_ms, (int, float)):
                bucket["_latencies"].append(float(latency_ms))
            if isinstance(ttft_ms, (int, float)):
                bucket["_ttfts"].append(float(ttft_ms))
            if isinstance(m.get("nps"), (int, float)):
                bucket["_nps"].append(float(m["nps"]))
            if isinstance(tps, (int, float)):
                bucket["_tps"].append(float(tps))
            recent_results.append({
                "ts": ev.get("ts"),
                "stage": stage,
                "variant": variant,
                "case_id": case_id,
                "case_label": ev.get("case_label", (ev.get("position") or {}).get("label")),
                "repeat": repeat,
                "outcome": outcome,
                "metrics": m,
                "position": ev.get("position"),
                "message": ev.get("message"),
            })
            if active_case and active_case.get("case_id") == case_id and (repeat is None or active_case.get("repeat") == repeat):
                active_case = None
        elif ev_name in ("run_done", "run_complete", "run_completed", "benchmark_complete"):
            status = "completed"
            ended_at = str(ev.get("ts"))
            active_case = None
        elif ev_name in ("run_cancelled", "benchmark_cancelled"):
            status = "cancelled"
            ended_at = str(ev.get("ts"))
            active_case = None
        elif ev_name in ("run_failed", "benchmark_failed"):
            status = "failed"
            ended_at = str(ev.get("ts"))
            active_case = None
        elif ev_name in ("run_interrupted", "benchmark_interrupted"):
            status = "interrupted"
            ended_at = str(ev.get("ts"))
            active_case = None

    # Use explicit counts if reported, otherwise fall back to observed case outcomes.
    completed = latest_counts["completed"] if "completed" in counts_seen else len(seen_outcomes)
    passed = latest_counts["passed"] if "passed" in counts_seen else sum(1 for v in seen_outcomes.values() if v == "passed")
    failed = latest_counts["failed"] if "failed" in counts_seen else sum(1 for v in seen_outcomes.values() if v == "failed")
    skipped = latest_counts["skipped"] if "skipped" in counts_seen else sum(1 for v in seen_outcomes.values() if v == "skipped")
    total = latest_counts["total"] if "total" in counts_seen else completed
    pending = max(0, total - completed) if total else 0
    progress_pct = round(completed * 100 / total, 1) if total else 0.0

    start_epoch = _parse_iso(started_at)
    end_epoch = _parse_iso(ended_at) if ended_at else time.time()
    elapsed_s = round(max(0.0, end_epoch - start_epoch), 1) if start_epoch is not None else None
    eta_s = None
    if status == "running" and elapsed_s is not None and completed > 0 and pending > 0:
        eta_s = round((elapsed_s / completed) * pending, 1)

    formatted_variants: dict[str, Any] = {}
    all_lat: list[float] = []
    all_nps: list[float] = []
    all_tps: list[float] = []
    for vname, b in per_variant.items():
        lats, ttfts, nps_list, tps_list = b["_latencies"], b["_ttfts"], b["_nps"], b["_tps"]
        all_lat.extend(lats)
        all_nps.extend(nps_list)
        all_tps.extend(tps_list)
        formatted_variants[vname] = {
            "completed": b["completed"],
            "passed": b["passed"] if b["_outcome_observed"] else None,
            "failed": b["failed"] if b["_outcome_observed"] else None,
            "skipped": b["skipped"] if b["_outcome_observed"] else None,
            "avg_latency_ms": round(sum(lats) / len(lats), 1) if lats else None,
            "max_latency_ms": round(max(lats), 1) if lats else None,
            "avg_ttft_ms": round(sum(ttfts) / len(ttfts), 1) if ttfts else None,
            "avg_nps": round(sum(nps_list) / len(nps_list), 0) if nps_list else None,
            "avg_tps": round(sum(tps_list) / len(tps_list), 1) if tps_list else None,
        }

    return {
        "run_id": run_id,
        "source": source_file,
        "benchmark": benchmark,
        "benchmark_type": benchmark_type,
        "attribution": attribution,
        "phase": phase,
        "stage": stage,
        "status": status,
        "started_at": started_at,
        "ended_at": ended_at,
        "last_event_at": str(last.get("ts")) if last.get("ts") else None,
        "elapsed_s": elapsed_s,
        "eta_s": eta_s,
        "counts": {
            "total": total,
            "completed": completed,
            "passed": passed,
            "failed": failed,
            "skipped": skipped,
            "pending": pending,
            "progress_pct": progress_pct,
        },
        "active_case": active_case,
        "position": position,
        "config": config,
        "live_metrics": live_metrics,
        "per_variant": formatted_variants,
        "recent_results": recent_results[-25:],
        "avg_latency_ms": round(sum(all_lat) / len(all_lat), 1) if all_lat else None,
        "avg_nps": round(sum(all_nps) / len(all_nps), 0) if all_nps else None,
        "avg_tps": round(sum(all_tps) / len(all_tps), 1) if all_tps else None,
    }


def _discover_runs() -> list[tuple[str, float, Path]]:
    discovered: list[tuple[str, float, Path]] = []
    if RUNS_DIR.is_dir():
        for p in RUNS_DIR.glob("*.jsonl"):
            try:
                discovered.append((p.stem, p.stat().st_mtime, p))
            except OSError:
                continue
    if EVENTS.is_file():
        try:
            discovered.append(("events-legacy", EVENTS.stat().st_mtime, EVENTS))
        except OSError:
            pass
    discovered.sort(key=lambda item: item[1], reverse=True)
    return discovered


def _pid_is_alive(pid: int | None) -> bool:
    if not isinstance(pid, int) or psutil is None:
        return False
    try:
        proc = psutil.Process(pid)
        return proc.is_running() and proc.status() != psutil.STATUS_ZOMBIE
    except (psutil.NoSuchProcess, psutil.AccessDenied, OSError):
        return False


class Handler(BaseHTTPRequestHandler):
    server_version = "ChessLensMonitor/2.0"

    def log_message(self, fmt: str, *args: Any) -> None:
        return

    def _allowed(self) -> bool:
        host = self.headers.get("Host", "").split(":", 1)[0].strip("[]").lower()
        origin = self.headers.get("Origin")
        return host in {"127.0.0.1", "localhost", "::1"} and (
            origin is None or re.match(r"^https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$", origin) is not None
        )

    def do_GET(self) -> None:
        if not self._allowed():
            self.send_error(403, "Localhost access only")
            return
        parsed = urlparse(self.path)
        route = parsed.path
        qs = parse_qs(parsed.query)
        requested_run = (qs.get("run") or [None])[0]
        if route == "/api/snapshot":
            self._json(snapshot(requested_run))
        elif route == "/api/export":
            self._json(export_run(requested_run))
        elif route == "/api/events":
            self._sse(requested_run)
        elif route == "/" or route == "/index.html":
            self._file("index.html", "text/html; charset=utf-8")
        elif route in ("/app.js", "/styles.css", "/protocol.md"):
            ctype = "text/javascript; charset=utf-8" if route.endswith(".js") else ("text/css; charset=utf-8" if route.endswith(".css") else "text/markdown; charset=utf-8")
            self._file(route.lstrip("/"), ctype)
        else:
            self.send_error(404)

    def do_POST(self) -> None:
        if not self._allowed():
            self.send_error(403, "Localhost access only")
            return
        route = urlparse(self.path).path
        if route == "/api/stop":
            self._json({"stopping": True})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
        else:
            self.send_error(404)

    def _file(self, name: str, ctype: str) -> None:
        data = (Path(__file__).parent / name).read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _json(self, value: Any) -> None:
        raw = json.dumps(value, separators=(",", ":")).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _sse(self, requested_run: str | None) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "keep-alive")
        self.end_headers()
        while True:
            try:
                self.wfile.write(f"data: {json.dumps(snapshot(requested_run), separators=(',', ':'))}\n\n".encode())
                self.wfile.flush()
                time.sleep(POLL_SECONDS)
            except (BrokenPipeError, ConnectionResetError, OSError):
                return


_lock = threading.Lock()
_last_sample: dict[str, float] = {}
_cached: dict[str, dict[str, Any]] = {}
_stage_hw: dict[str, dict[str, dict[str, Any]]] = {}


def system_snapshot() -> dict[str, Any]:
    if psutil is None:
        return {"available": False, "reason": "Install requirements.txt to enable psutil telemetry", "cpu_pct": None, "per_core": [], "ram": None, "temperatures": []}
    freq = psutil.cpu_freq()
    vm = psutil.virtual_memory()
    temps: list[dict[str, Any]] = []
    try:
        for group, entries in (psutil.sensors_temperatures() or {}).items():
            for item in entries:
                temps.append({"sensor": group, "label": item.label or group, "current_c": item.current, "high_c": item.high})
    except (AttributeError, OSError, NotImplementedError):
        pass
    return {
        "available": True,
        "cpu_pct": psutil.cpu_percent(interval=None),
        "per_core": psutil.cpu_percent(interval=None, percpu=True),
        "cpu_clock_mhz": round(freq.current, 1) if freq else None,
        "ram": {"used_mb": round(vm.used / 1048576, 1), "total_mb": round(vm.total / 1048576, 1), "pct": vm.percent},
        "temperatures": temps,
        "battery": None,
    }


def _record_stage_hw(run_key: str, stage: str, sys_data: dict[str, Any], gpu_data: dict[str, Any]) -> list[dict[str, Any]]:
    stages = _stage_hw.setdefault(run_key, {})
    bucket = stages.setdefault(stage, {"stage": stage, "samples": 0, "cpu_sum": 0.0, "cpu_peak": None, "gpu_sum": 0.0, "gpu_peak": None, "ram_pct": None})
    bucket["samples"] += 1
    cpu = sys_data.get("cpu_pct")
    if isinstance(cpu, (int, float)):
        bucket["cpu_sum"] += float(cpu)
        bucket["cpu_peak"] = max(bucket["cpu_peak"], float(cpu)) if bucket["cpu_peak"] is not None else float(cpu)
    gpu_pct = gpu_data.get("gpu_pct")
    if isinstance(gpu_pct, (int, float)):
        bucket["gpu_sum"] += float(gpu_pct)
        bucket["gpu_peak"] = max(bucket["gpu_peak"], float(gpu_pct)) if bucket["gpu_peak"] is not None else float(gpu_pct)
    if isinstance((sys_data.get("ram") or {}).get("pct"), (int, float)):
        bucket["ram_pct"] = sys_data["ram"]["pct"]
    out: list[dict[str, Any]] = []
    for item in stages.values():
        n = item["samples"]
        out.append({
            "stage": item["stage"],
            "samples": n,
            "cpu_avg_pct": round(item["cpu_sum"] / n, 1) if item["cpu_peak"] is not None else None,
            "cpu_peak_pct": round(item["cpu_peak"], 1) if item["cpu_peak"] is not None else None,
            "gpu_avg_pct": round(item["gpu_sum"] / n, 1) if item["gpu_peak"] is not None else None,
            "gpu_peak_pct": round(item["gpu_peak"], 1) if item["gpu_peak"] is not None else None,
            "ram_pct": item["ram_pct"],
        })
    return out


def snapshot(requested_run: str | None = None) -> dict[str, Any]:
    cache_key = requested_run or "__auto__"
    now = time.monotonic()
    with _lock:
        if cache_key in _cached and now - _last_sample.get(cache_key, 0.0) < POLL_SECONDS:
            return _cached[cache_key]

        doc, err, mtime = safe_results()
        gpu = gpu_snapshot()
        sys_data = system_snapshot()
        gpu_by_pid = {int(p["pid"]): p.get("used_vram_mb") for p in gpu.get("processes", []) if p.get("pid") is not None}

        discovered = _discover_runs()
        sessions: list[dict[str, Any]] = []
        selected_events: list[dict[str, Any]] = []
        unified_run: dict[str, Any] | None = None
        registered_pids: set[int] = set()
        summaries: list[tuple[dict[str, Any], list[dict[str, Any]], float]] = []

        for stem, _, path in discovered:
            evs = _read_jsonl(path)
            summary = _summarize_events(evs, path.name)
            if not summary:
                continue
            pid = summary.get("attribution", {}).get("pid")
            if summary["status"] == "running":
                stale_s = time.time() - (_parse_iso(summary.get("last_event_at")) or time.time())
                if isinstance(pid, int) and psutil is not None and not _pid_is_alive(pid):
                    summary["status"] = "interrupted"
                    summary["ended_at"] = summary.get("last_event_at")
                    start_epoch = _parse_iso(summary.get("started_at"))
                    end_epoch = _parse_iso(summary.get("ended_at"))
                    summary["elapsed_s"] = round(max(0.0, end_epoch - start_epoch), 1) if start_epoch is not None and end_epoch is not None else None
                    summary["eta_s"] = None
                elif stale_s > 300 and (not isinstance(pid, int) or psutil is None):
                    summary["status"] = "interrupted"
                    summary["ended_at"] = summary.get("last_event_at")
                    start_epoch = _parse_iso(summary.get("started_at"))
                    end_epoch = _parse_iso(summary.get("ended_at"))
                    summary["elapsed_s"] = round(max(0.0, end_epoch - start_epoch), 1) if start_epoch is not None and end_epoch is not None else None
                    summary["eta_s"] = None
            if summary["status"] == "running":
                if isinstance(pid, int):
                    registered_pids.add(pid)
                for ev in evs:
                    if isinstance(ev.get("pid"), int):
                        registered_pids.add(ev["pid"])
            summaries.append((summary, evs, _parse_iso(summary.get("started_at")) or 0.0))

        # Auto mode chooses an active run first; otherwise it displays the
        # newest retained session. A requested run always remains authoritative.
        summaries.sort(key=lambda row: (row[0]["status"] == "running", row[2]), reverse=True)
        for summary, evs, _ in summaries:
            sessions.append({
                "run_id": summary["run_id"],
                "benchmark": summary["benchmark"],
                "benchmark_type": summary["benchmark_type"],
                "status": summary["status"],
                "started_at": summary["started_at"],
                "elapsed_s": summary["elapsed_s"],
                "attribution": summary["attribution"],
                "completed": summary["counts"]["completed"],
                "total": summary["counts"]["total"],
                "passed": summary["counts"]["passed"],
                "failed": summary["counts"]["failed"],
                "avg_latency_ms": summary["avg_latency_ms"],
                "avg_nps": summary["avg_nps"],
                "avg_tps": summary["avg_tps"],
            })
        if requested_run:
            selected = next(((s, evs) for s, evs, _ in summaries if s["run_id"] == requested_run), None)
        else:
            selected = next(((s, evs) for s, evs, _ in summaries if s["status"] == "running"), None)
            if selected is None and summaries:
                selected = (summaries[0][0], summaries[0][1])
        if selected:
            unified_run, selected_events = selected

        processes = collect_processes(registered_pids=registered_pids, gpu_by_pid=gpu_by_pid)
        bench = build_benchmark(doc, processes)

        excl_cpu = excl_ram = excl_vram = 0.0
        shared_cpu = shared_ram = shared_vram = 0.0
        total_procs = 0
        for p in processes:
            family = [p, *p.get("children", [])]
            total_procs += len(family)
            c_sum = sum(float(x.get("cpu_pct") or 0.0) for x in family)
            r_sum = sum(float(x.get("rss_mb") or 0.0) for x in family)
            v_sum = sum(float(x.get("gpu_vram_mb") or 0.0) for x in family)
            if p.get("shared"):
                shared_cpu += c_sum
                shared_ram += r_sum
                shared_vram += v_sum
            else:
                excl_cpu += c_sum
                excl_ram += r_sum
                excl_vram += v_sum

        process_totals = {
            "count": total_procs,
            "root_count": len(processes),
            "cpu_pct": round(excl_cpu + shared_cpu, 1),
            "rss_mb": round(excl_ram + shared_ram, 1),
            "gpu_vram_mb": round(excl_vram + shared_vram, 1),
            "exclusive_cpu_pct": round(excl_cpu, 1),
            "exclusive_rss_mb": round(excl_ram, 1),
            "exclusive_gpu_vram_mb": round(excl_vram, 1),
            "shared_ollama_cpu_pct": round(shared_cpu, 1),
            "shared_ollama_rss_mb": round(shared_ram, 1),
            "shared_ollama_gpu_vram_mb": round(shared_vram, 1),
        }

        if doc is not None:
            sessions.append({
                "run_id": "legacy-coach-benchmark",
                "benchmark": "AI Coach Model Benchmark (Legacy JSON)",
                "benchmark_type": "coach",
                "status": "completed" if bench["stage"] == "complete" else ("running" if any("benchmark" in str(p.get("command", "")).lower() for p in processes) else "interrupted"),
                "started_at": doc.get("started_at"),
                "elapsed_s": None,
                "attribution": {
                    "agent": "Unknown",
                    "agent_session_id": None,
                    "run_id": "legacy-coach-benchmark",
                    "git_branch": None,
                    "git_commit": None,
                    "working_dir": None,
                    "started_at": doc.get("started_at"),
                    "script_name": "benchmark-coach-models.py",
                    "pid": None,
                    "ppid": None,
                },
                "completed": bench["completed"],
                "total": bench["total"],
                "passed": bench["passed"],
                "failed": bench["failed"],
                "avg_latency_ms": None,
                "avg_nps": None,
                "avg_tps": None,
            })

        active_runs = [s for s in sessions if s["status"] == "running"]

        if requested_run == "legacy-coach-benchmark":
            unified_run = None
            selected_events = []

        active_stage = (unified_run or {}).get("stage") or bench.get("stage") or "idle"
        run_key = (unified_run or {}).get("run_id") or "legacy-coach-benchmark"
        stage_hw = _record_stage_hw(run_key, str(active_stage), sys_data, gpu)

        payload = {
            "time": datetime.now(timezone.utc).isoformat(),
            "result_mtime": mtime,
            "read_error": err,
            "benchmark": bench,
            "unified_run": unified_run,
            "active_runs": active_runs,
            "sessions": sessions,
            "stage_hardware": stage_hw,
            "system": sys_data,
            "gpu": gpu,
            "ollama": ollama_ps(),
            "processes": processes,
            "process_totals": process_totals,
            "summary": summary_from_saved(doc),
            "structured_events": selected_events[-300:],
            "started_at": (unified_run or {}).get("started_at") or (doc.get("started_at") if doc else None),
            "dataset_count": int(doc.get("dataset_count", 52)) if doc else None,
        }
        _cached[cache_key] = payload
        _last_sample[cache_key] = now
        return payload


def export_run(requested_run: str | None = None) -> dict[str, Any]:
    snap = snapshot(requested_run)
    u = snap.get("unified_run")
    if u:
        return {
            "exported_at": datetime.now(timezone.utc).isoformat(),
            "run_id": u["run_id"],
            "benchmark": u["benchmark"],
            "benchmark_type": u["benchmark_type"],
            "status": u["status"],
            "attribution": u["attribution"],
            "counts": u["counts"],
            "config": u["config"],
            "per_variant": u["per_variant"],
            "recent_results": u["recent_results"],
        }
    doc, _, _ = safe_results()
    return {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "run_id": "legacy-coach-benchmark",
        "benchmark": "AI Coach Model Benchmark (Legacy JSON)",
        "benchmark_type": "coach",
        "attribution": {
            "agent": "Unknown",
            "agent_session_id": None,
            "run_id": "legacy-coach-benchmark",
            "git_branch": None,
            "git_commit": None,
            "working_dir": None,
            "started_at": doc.get("started_at") if doc else None,
            "script_name": "benchmark-coach-models.py",
            "pid": None,
            "ppid": None,
        },
        "benchmark_summary": snap.get("benchmark"),
        "summary": snap.get("summary"),
    }


class LocalHTTPServer(ThreadingHTTPServer):
    # On Windows, SO_REUSEADDR (allow_reuse_address=True) lets multiple processes bind the same port silently.
    allow_reuse_address = False


def main() -> None:
    if psutil is not None:
        psutil.cpu_percent(interval=None)
    try:
        httpd = LocalHTTPServer(("127.0.0.1", PORT), Handler)
    except OSError as exc:
        print(f"Could not bind http://127.0.0.1:{PORT}: {exc}", file=sys.stderr)
        print("Another monitor instance may already be running on this port.", file=sys.stderr)
        sys.exit(1)
    print(f"ChessLens Benchmark Monitor: http://127.0.0.1:{PORT}", flush=True)
    print("Read-only mode. Press Ctrl+C to stop monitoring.", flush=True)
    try:
        httpd.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        print("\nMonitor stopped.")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
