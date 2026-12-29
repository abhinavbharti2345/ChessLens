from __future__ import annotations

import ctypes
import json
import math
import os
import random
import re
import statistics
import subprocess
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

import httpx

ROOT = Path(__file__).resolve().parents[2]
API_DIR = ROOT / "apps" / "api"
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

from app.api.v1.coach import trim_conversation_history  # noqa: E402
from app.prompts.coach_prompts import COACH_TEMPERATURE, build_coach_system_prompt  # noqa: E402
from app.services.ai.coach_checker import (  # noqa: E402
    check_markdown_formatting,
    evaluate_coach_response,
)

OLLAMA_BASE = os.environ.get("OLLAMA_BASE_URL", "http://127.0.0.1:11434").rstrip("/")
MODELS = ("qwen3:8b", "qwen3.5:9b")
NUM_CTX = 4096
NUM_PREDICT: int | None = None  # Ollama default (-1: bounded by num_ctx / EOS)
DATASET_PATH = Path(__file__).resolve().parent / "coach_benchmark_dataset.json"
RESULTS_PATH = Path(__file__).resolve().parent / "coach_benchmark_results.json"
BLIND_MD_PATH = Path(__file__).resolve().parent / "coach_blind_review.md"
BLIND_KEY_PATH = Path(__file__).resolve().parent / "coach_blind_key.json"


# --- Windows telemetry helpers (CPU%, RAM, GPU VRAM/Util/Temp, ollama ps) ---


class _FILETIME(ctypes.Structure):
    _fields_ = [("dwLowDateTime", ctypes.c_uint32), ("dwHighDateTime", ctypes.c_uint32)]


class _MEMORYSTATUSEX(ctypes.Structure):
    _fields_ = [
        ("dwLength", ctypes.c_uint32),
        ("dwMemoryLoad", ctypes.c_uint32),
        ("ullTotalPhys", ctypes.c_uint64),
        ("ullAvailPhys", ctypes.c_uint64),
        ("ullTotalPageFile", ctypes.c_uint64),
        ("ullAvailPageFile", ctypes.c_uint64),
        ("ullTotalVirtual", ctypes.c_uint64),
        ("ullAvailVirtual", ctypes.c_uint64),
        ("ullAvailExtendedVirtual", ctypes.c_uint64),
    ]


def _ft_to_int(ft: _FILETIME) -> int:
    return (int(ft.dwHighDateTime) << 32) | int(ft.dwLowDateTime)


def read_cpu_times() -> tuple[int, int, int] | None:
    if os.name != "nt":
        return None
    idle, kernel, user = _FILETIME(), _FILETIME(), _FILETIME()
    ok = ctypes.windll.kernel32.GetSystemTimes(
        ctypes.byref(idle), ctypes.byref(kernel), ctypes.byref(user)
    )
    if not ok:
        return None
    return _ft_to_int(idle), _ft_to_int(kernel), _ft_to_int(user)


def compute_cpu_percent(t0: tuple[int, int, int] | None, t1: tuple[int, int, int] | None) -> float | None:
    if not t0 or not t1:
        return None
    idle_d = t1[0] - t0[0]
    total_d = (t1[1] - t0[1]) + (t1[2] - t0[2])
    if total_d <= 0:
        return None
    busy = max(0, total_d - idle_d)
    return round((busy / total_d) * 100.0, 1)


def read_ram_mb() -> dict[str, Any]:
    if os.name != "nt":
        return {}
    stat = _MEMORYSTATUSEX()
    stat.dwLength = ctypes.sizeof(_MEMORYSTATUSEX)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
        return {}
    total_mb = stat.ullTotalPhys / (1024 * 1024)
    avail_mb = stat.ullAvailPhys / (1024 * 1024)
    return {
        "ram_total_mb": round(total_mb, 1),
        "ram_used_mb": round(total_mb - avail_mb, 1),
        "ram_load_pct": stat.dwMemoryLoad,
    }


def read_nvidia_smi() -> dict[str, Any]:
    try:
        out = subprocess.check_output(
            [
                "nvidia-smi",
                "--query-gpu=name,memory.used,memory.total,utilization.gpu,temperature.gpu",
                "--format=csv,noheader,nounits",
            ],
            text=True,
            timeout=5,
        ).strip()
        if not out:
            return {}
        line = out.splitlines()[0]
        parts = [p.strip() for p in line.split(",")]
        return {
            "gpu_name": parts[0],
            "vram_used_mb": float(parts[1]),
            "vram_total_mb": float(parts[2]),
            "gpu_util_pct": float(parts[3]),
            "gpu_temp_c": float(parts[4]),
        }
    except Exception as exc:
        return {"gpu_error": str(exc)}


def read_ollama_ps() -> dict[str, Any]:
    try:
        out = subprocess.check_output(["ollama", "ps"], text=True, timeout=5)
    except Exception as exc:
        return {"raw": "", "entries": [], "error": str(exc)}
    lines = [ln for ln in out.splitlines() if ln.strip()]
    entries: list[dict[str, str]] = []
    if len(lines) >= 2:
        for ln in lines[1:]:
            cols = re.split(r"\s{2,}", ln.strip())
            if len(cols) >= 6:
                entries.append(
                    {
                        "name": cols[0],
                        "id": cols[1],
                        "size": cols[2],
                        "processor": cols[3],
                        "context": cols[4],
                        "until": cols[5],
                    }
                )
    return {"raw": out.strip(), "entries": entries}


def collect_model_metadata(client: httpx.Client) -> dict[str, Any]:
    ollama_ver = subprocess.check_output(["ollama", "--version"], text=True, timeout=5).strip()
    tags_resp = client.get(f"{OLLAMA_BASE}/api/tags")
    tags_resp.raise_for_status()
    tags_by_name = {m["name"]: m for m in tags_resp.json().get("models", [])}

    models_meta: dict[str, Any] = {}
    for model in MODELS:
        show_resp = client.post(f"{OLLAMA_BASE}/api/show", json={"model": model})
        show_resp.raise_for_status()
        show_data = show_resp.json()
        tag_info = tags_by_name.get(model, {})
        model_info = show_data.get("model_info") or {}
        native_ctx = next(
            (v for k, v in model_info.items() if "context_length" in str(k).lower()),
            None,
        )
        models_meta[model] = {
            "name": model,
            "digest": tag_info.get("digest"),
            "size_bytes": tag_info.get("size"),
            "details": show_data.get("details") or tag_info.get("details"),
            "capabilities": show_data.get("capabilities"),
            "native_context_length": native_ctx,
            "modelfile_parameters": show_data.get("parameters"),
        }
    return {
        "ollama_version": ollama_ver,
        "temperature": COACH_TEMPERATURE,
        "num_ctx": NUM_CTX,
        "num_predict": NUM_PREDICT if NUM_PREDICT is not None else "default (-1)",
        "models": models_meta,
    }


def unload_model(client: httpx.Client, model: str) -> None:
    try:
        client.post(
            f"{OLLAMA_BASE}/api/chat",
            json={"model": model, "messages": [], "keep_alive": 0},
            timeout=15.0,
        )
    except Exception:
        pass
    for _ in range(15):
        ps = read_ollama_ps()
        if not any(e["name"].startswith(model) for e in ps.get("entries", [])):
            return
        time.sleep(0.25)


# Use shared check_markdown_formatting imported from app.services.ai.coach_checker


# --- Core inference runner ---


def run_single_inference(
    client: httpx.Client,
    model: str,
    case: dict[str, Any],
    *,
    think: bool,
    keep_alive: str | int = "10m",
    timeout: float = 120.0,
) -> dict[str, Any]:
    system_prompt = build_coach_system_prompt(case["skill_level"], case["mode"])
    user_payload = json.dumps(
        {
            "mode": case["mode"],
            "user_message": case["user_message"],
            "move_context": case["move_context_llm"],
        }
    )
    history = trim_conversation_history(
        case.get("conversation_history") or [],
        system_prompt=system_prompt,
        user_prompt=user_payload,
    )
    messages = [
        {"role": "system", "content": system_prompt},
        *history,
        {"role": "user", "content": user_payload},
    ]
    options: dict[str, Any] = {"temperature": COACH_TEMPERATURE, "num_ctx": NUM_CTX}
    if NUM_PREDICT is not None:
        options["num_predict"] = NUM_PREDICT
    payload = {
        "model": model,
        "stream": True,
        "think": think,
        "keep_alive": keep_alive,
        "options": options,
        "messages": messages,
    }

    content_chunks: list[str] = []
    thinking_chunks: list[str] = []
    first_any_s: float | None = None
    first_content_s: float | None = None
    done_meta: dict[str, Any] = {}

    cpu_t0 = read_cpu_times()
    t0 = time.perf_counter()

    with client.stream("POST", f"{OLLAMA_BASE}/api/chat", json=payload, timeout=timeout) as resp:
        resp.raise_for_status()
        for line in resp.iter_lines():
            if not line:
                continue
            chunk = json.loads(line)
            msg = chunk.get("message") or {}
            think_tok = msg.get("thinking") or ""
            tok = msg.get("content") or ""
            now = time.perf_counter() - t0
            if (think_tok or tok) and first_any_s is None:
                first_any_s = now
            if think_tok:
                thinking_chunks.append(think_tok)
            if tok:
                if first_content_s is None:
                    first_content_s = now
                content_chunks.append(tok)
            if chunk.get("done"):
                done_meta = chunk

    total_wall_s = time.perf_counter() - t0
    cpu_t1 = read_cpu_times()
    cpu_pct = compute_cpu_percent(cpu_t0, cpu_t1)

    text = "".join(content_chunks).strip()
    thinking_text = "".join(thinking_chunks).strip()

    load_ns = int(done_meta.get("load_duration") or 0)
    prompt_cnt = int(done_meta.get("prompt_eval_count") or 0)
    prompt_ns = int(done_meta.get("prompt_eval_duration") or 0)
    eval_cnt = int(done_meta.get("eval_count") or 0)
    eval_ns = int(done_meta.get("eval_duration") or 0)
    done_flag = bool(done_meta.get("done")) if "done" in done_meta else None
    done_reason = done_meta.get("done_reason")
    total_ctx_tokens = prompt_cnt + eval_cnt

    prompt_tps = round(prompt_cnt / (prompt_ns / 1e9), 1) if prompt_ns > 0 and prompt_cnt > 0 else None
    gen_tps = round(eval_cnt / (eval_ns / 1e9), 1) if eval_ns > 0 and eval_cnt > 0 else None

    checker_case = {
        **case,
        "move_context": {
            "winProbBefore": case["winProbBefore"],
            "winProbAfter": case["winProbAfter"],
        },
    }
    eval_res = evaluate_coach_response(checker_case, case["move_context_llm"], text)

    return {
        "case_id": case["id"],
        "category": case["category"],
        "label": case["label"],
        "model": model,
        "think": think,
        "ttft_s": round(first_content_s if first_content_s is not None else total_wall_s, 4),
        "ttft_any_s": round(first_any_s if first_any_s is not None else total_wall_s, 4),
        "total_s": round(total_wall_s, 4),
        "load_ms": round(load_ns / 1e6, 2),
        "prompt_eval_count": prompt_cnt,
        "prompt_eval_ms": round(prompt_ns / 1e6, 2),
        "prompt_tps": prompt_tps,
        "eval_count": eval_cnt,
        "eval_ms": round(eval_ns / 1e6, 2),
        "gen_tps": gen_tps,
        "prompt_plus_eval_tokens": total_ctx_tokens,
        "num_ctx": NUM_CTX,
        "num_predict": NUM_PREDICT if NUM_PREDICT is not None else "default (-1)",
        "hit_num_ctx": total_ctx_tokens >= NUM_CTX,
        "done": done_flag,
        "done_reason": done_reason,
        "cpu_pct_mean_during": cpu_pct,
        "thinking_chars": len(thinking_text),
        "text": text,
        "empty_response": eval_res["empty_response"],
        "errors": eval_res["factual_errors"],
        "legal_alternative_moves": eval_res["legal_alternative_moves"],
        "markdown_issues": eval_res["formatting_errors"],
    }


def percentile(values: list[float], pct: float) -> float | None:
    if not values:
        return None
    s = sorted(values)
    k = (len(s) - 1) * pct
    f = math.floor(k)
    c = math.ceil(k)
    if f == c:
        return round(s[int(k)], 4)
    return round(s[f] + (s[c] - s[f]) * (k - f), 4)


def summarize_runs(runs: list[dict[str, Any]]) -> dict[str, Any]:
    if not runs:
        return {}
    totals = [r["total_s"] for r in runs]
    ttfts = [r["ttft_s"] for r in runs]
    gen_tps_vals = [r["gen_tps"] for r in runs if r["gen_tps"] is not None]
    prompt_tps_vals = [r["prompt_tps"] for r in runs if r["prompt_tps"] is not None]
    eval_cnts = [r["eval_count"] for r in runs]
    prompt_cnts = [r["prompt_eval_count"] for r in runs]

    error_type_counts: Counter[str] = Counter()
    done_reason_counts: Counter[str] = Counter()
    empty_runs = 0
    formatting_runs = 0
    factual_error_runs = 0
    usable_pass_runs = 0
    any_failure_runs = 0
    illegal_runs = 0
    unsupported_engine_runs = 0
    legal_alt_runs = 0
    wrong_square_runs = 0
    wrong_side_runs = 0
    cls_mismatch_runs = 0
    false_mate_runs = 0
    hit_num_ctx_runs = 0

    pos_factual: dict[int, list[bool]] = defaultdict(list)
    pos_any_fail: dict[int, list[bool]] = defaultdict(list)

    for r in runs:
        is_empty = bool(r.get("empty_response")) or not str(r.get("text") or "").strip()
        errs = list(r.get("errors") or [])
        fmt_errs = [f for f in (r.get("markdown_issues") or []) if f != "empty_response"]
        legal_alts = list(r.get("legal_alternative_moves") or [])

        if is_empty:
            empty_runs += 1
        if fmt_errs:
            formatting_runs += 1
        if errs:
            factual_error_runs += 1
        if legal_alts:
            legal_alt_runs += 1

        failed_any = is_empty or bool(errs) or bool(fmt_errs)
        if failed_any:
            any_failure_runs += 1
        else:
            usable_pass_runs += 1

        prefixes = {e.split(":")[0] for e in errs}
        for p in prefixes:
            error_type_counts[p] += 1
        if "illegal_move" in prefixes:
            illegal_runs += 1
        if "unsupported_engine_move" in prefixes:
            unsupported_engine_runs += 1
        if "wrong_square" in prefixes:
            wrong_square_runs += 1
        if "wrong_side" in prefixes:
            wrong_side_runs += 1
        if "classification_mismatch" in prefixes:
            cls_mismatch_runs += 1
        if "false_forced_mate" in prefixes:
            false_mate_runs += 1

        prompt_plus_eval = int(r.get("prompt_eval_count") or 0) + int(r.get("eval_count") or 0)
        if r.get("hit_num_ctx") or prompt_plus_eval >= NUM_CTX:
            hit_num_ctx_runs += 1
        dr = str(r.get("done_reason") or "not_captured")
        done_reason_counts[dr] += 1

        cid = int(r["case_id"])
        pos_factual[cid].append(bool(errs))
        pos_any_fail[cid].append(failed_any)

    n_runs = len(runs)
    non_empty_runs = n_runs - empty_runs
    n_positions = len(pos_factual)
    pos_any_factual = sum(1 for flags in pos_factual.values() if any(flags))
    pos_all_factual = sum(1 for flags in pos_factual.values() if all(flags))
    pos_any_failure = sum(1 for flags in pos_any_fail.values() if any(flags))
    pos_all_failure = sum(1 for flags in pos_any_fail.values() if all(flags))

    return {
        "n_runs": n_runs,
        "n_positions": n_positions,
        "ttft_median_s": round(statistics.median(ttfts), 3),
        "ttft_p95_s": percentile(ttfts, 0.95),
        "total_median_s": round(statistics.median(totals), 3),
        "total_p95_s": percentile(totals, 0.95),
        "prompt_eval_count_median": round(statistics.median(prompt_cnts), 1),
        "prompt_tps_median": round(statistics.median(prompt_tps_vals), 1) if prompt_tps_vals else None,
        "gen_tps_median": round(statistics.median(gen_tps_vals), 1) if gen_tps_vals else None,
        "eval_count_median": round(statistics.median(eval_cnts), 1),
        "hit_num_ctx_runs": hit_num_ctx_runs,
        "done_reason_counts": dict(done_reason_counts),
        # Separated failure categories
        "empty_response_runs": empty_runs,
        "empty_response_rate_pct": round((empty_runs / n_runs) * 100.0, 2),
        "formatting_failure_runs": formatting_runs,
        "formatting_failure_rate_pct": round((formatting_runs / n_runs) * 100.0, 2),
        "runs_with_factual_error": factual_error_runs,
        "factual_error_rate_pct": round((factual_error_runs / n_runs) * 100.0, 2),
        "factual_error_rate_non_empty_pct": (
            round((factual_error_runs / non_empty_runs) * 100.0, 2) if non_empty_runs > 0 else None
        ),
        "runs_with_any_failure": any_failure_runs,
        "any_failure_rate_pct": round((any_failure_runs / n_runs) * 100.0, 2),
        "usable_pass_runs": usable_pass_runs,
        "usable_pass_rate_pct": round((usable_pass_runs / n_runs) * 100.0, 2),
        # Position-level error rates
        "positions_with_any_factual_error": pos_any_factual,
        "position_any_factual_error_rate_pct": round((pos_any_factual / n_positions) * 100.0, 2),
        "positions_with_all_repeats_factual_error": pos_all_factual,
        "position_all_repeats_factual_error_rate_pct": round((pos_all_factual / n_positions) * 100.0, 2),
        "positions_with_any_failure": pos_any_failure,
        "position_any_failure_rate_pct": round((pos_any_failure / n_positions) * 100.0, 2),
        "positions_with_all_repeats_failure": pos_all_failure,
        "position_all_repeats_failure_rate_pct": round((pos_all_failure / n_positions) * 100.0, 2),
        # Detailed factual breakdown + separated legal alternatives
        "illegal_move_runs": illegal_runs,
        "unsupported_engine_move_runs": unsupported_engine_runs,
        "legal_alternative_move_runs": legal_alt_runs,
        "wrong_square_runs": wrong_square_runs,
        "wrong_side_runs": wrong_side_runs,
        "classification_mismatch_runs": cls_mismatch_runs,
        "false_forced_mate_runs": false_mate_runs,
        "error_type_counts": dict(error_type_counts),
    }


def build_blind_review(
    cases: list[dict[str, Any]],
    main_runs_by_model: dict[str, list[dict[str, Any]]],
) -> tuple[str, dict[str, Any]]:
    # Pick 20 diverse cases covering every category + interesting cases
    desired_categories = [
        "opening_mistake",
        "middlegame_tactic",
        "quiet_positional",
        "defensive",
        "endgame",
        "missed_or_delayed_mate",
        "sacrifice_brilliant",
        "equal_moves",
        "hint_level4",
        "what_if",
        "chat_followup",
    ]
    by_cat: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for c in cases:
        by_cat[c["category"]].append(c)

    selected_ids: list[int] = []
    # 1st pass: 1 from each category
    for cat in desired_categories:
        for c in by_cat.get(cat, []):
            if c["id"] not in selected_ids:
                selected_ids.append(c["id"])
                break
    # 2nd pass: fill up to 20 prioritizing diverse categories & repeat-1 disagreement cases
    idx_lookup_a: dict[int, dict[str, Any]] = {}
    idx_lookup_b: dict[int, dict[str, Any]] = {}
    for r in main_runs_by_model["qwen3:8b"]:
        idx_lookup_a.setdefault(r["case_id"], r)
    for r in main_runs_by_model["qwen3.5:9b"]:
        idx_lookup_b.setdefault(r["case_id"], r)

    for c in cases:
        if len(selected_ids) >= 20:
            break
        cid = c["id"]
        if cid in selected_ids:
            continue
        ea = bool(idx_lookup_a[cid]["errors"])
        eb = bool(idx_lookup_b[cid]["errors"])
        if ea != eb:
            selected_ids.append(cid)

    for cat in desired_categories:
        if len(selected_ids) >= 20:
            break
        for c in by_cat.get(cat, []):
            if len(selected_ids) >= 20:
                break
            if c["id"] not in selected_ids:
                selected_ids.append(c["id"])

    selected_ids = sorted(selected_ids[:20])
    case_map = {c["id"]: c for c in cases}

    rng = random.Random(20260420)
    key_map: dict[str, dict[str, str]] = {}
    md_lines: list[str] = [
        "# ChessLens AI Coach — Blind 20-Position Quality Review",
        "",
        "Model names, timings, and automated flags are hidden in this file.",
        "For each position, grade **Answer A** vs **Answer B** using these criteria (1-5 scale or A/B/Tie preference):",
        "1. Chess Factual Accuracy (pieces, squares, legal lines, side perspective)",
        "2. Tactical & Strategic Insight (explains *why* the move works or fails)",
        "3. Clarity, Level Appropriateness & Actionability",
        "",
        "---",
        "",
    ]

    for num, cid in enumerate(selected_ids, start=1):
        c = case_map[cid]
        llm_ctx = c["move_context_llm"]
        swap = rng.random() < 0.5
        if swap:
            model_a, model_b = "qwen3.5:9b", "qwen3:8b"
        else:
            model_a, model_b = "qwen3:8b", "qwen3.5:9b"

        ans_a = idx_lookup_a[cid]["text"] if model_a == "qwen3:8b" else idx_lookup_b[cid]["text"]
        ans_b = idx_lookup_a[cid]["text"] if model_b == "qwen3:8b" else idx_lookup_b[cid]["text"]

        key_map[str(cid)] = {
            "blind_index": num,
            "A": model_a,
            "B": model_b,
            "category": c["category"],
            "label": c["label"],
        }

        md_lines.extend(
            [
                f"## Position {num} (Dataset #{cid}: {c['label']})",
                "",
                f"- **Category:** `{c['category']}` | **Skill:** `{c['skill_level']}` | **Mode:** `{c['mode']}`",
                f"- **FEN Before:** `{c['fenBefore']}`",
                f"- **Played:** {llm_ctx.get('playedMoveSummary')} | **Classification:** `{llm_ctx.get('classification')}`",
                f"- **Eval Change:** {llm_ctx.get('evalBeforeText')} -> {llm_ctx.get('evalAfterText')} ({llm_ctx.get('winChanceSummary')})",
                f"- **Stockfish Best:** `{llm_ctx.get('bestMoveSan')}` | **Best Line:** `{llm_ctx.get('bestLineNumbered')}`",
                f"- **Tactical Patterns:** {', '.join(llm_ctx.get('tacticalPatterns') or []) or 'none'}",
            ]
        )
        if c.get("user_message"):
            md_lines.append(f"- **User Question:** {c['user_message']}")
        md_lines.extend(
            [
                "",
                "### Answer A",
                ans_a,
                "",
                "### Answer B",
                ans_b,
                "",
                "- **Your Grade (A vs B / Notes):** ",
                "",
                "---",
                "",
            ]
        )

    return "\n".join(md_lines), {
        "seed": 20260420,
        "selected_case_ids": selected_ids,
        "positions": key_map,
    }


def main() -> None:
    dataset: list[dict[str, Any]] = json.loads(DATASET_PATH.read_text(encoding="utf-8"))
    print(f"Loaded {len(dataset)} frozen Stockfish+analyzePly cases.", flush=True)

    excluded_warmups = 0
    results: dict[str, Any] = {
        "started_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "dataset_count": len(dataset),
        "accounting": {
            "scored_inferences": 0,
            "excluded_warmups": 0,
            "total_inference_calls": 0,
        },
        "cold_start": {},
        "warm_52x3_runs": {m: [] for m in MODELS},
        "warm_52x3_telemetry": {m: [] for m in MODELS},
        "think_10_runs": {m: [] for m in MODELS},
        "stockfish_active_20_runs": {m: [] for m in MODELS},
        "stockfish_active_telemetry": {},
    }

    with httpx.Client() as client:
        results["environment"] = collect_model_metadata(client)
        results["baseline_hardware"] = {**read_ram_mb(), **read_nvidia_smi()}
        print(f"Environment: {results['environment']['ollama_version']}", flush=True)

        # Unload everything cleanly first
        for m in MODELS:
            unload_model(client, m)
        time.sleep(1.0)

        # --- Stage 1: Cold Start (think: false) ---
        print("\n=== Stage 1: Cold Start Measurement ===", flush=True)
        for m in MODELS:
            unload_model(client, m)
            time.sleep(1.0)
            gpu_idle = read_nvidia_smi()
            cold_run = run_single_inference(client, m, dataset[0], think=False, keep_alive="10m")
            ps_after = read_ollama_ps()
            gpu_loaded = read_nvidia_smi()
            ram_loaded = read_ram_mb()
            results["cold_start"][m] = {
                "run": cold_run,
                "ollama_ps": ps_after,
                "gpu_idle": gpu_idle,
                "gpu_loaded": gpu_loaded,
                "ram_loaded": ram_loaded,
            }
            print(
                f"  Cold {m}: total={cold_run['total_s']}s ttft={cold_run['ttft_s']}s "
                f"load={cold_run['load_ms']}ms vram={gpu_loaded.get('vram_used_mb')}MB ps={ps_after.get('entries')}",
                flush=True,
            )
            unload_model(client, m)

        # --- Stage 2: 52 positions x 3 repeats with think: false (alternating 13-pos blocks) ---
        print("\n=== Stage 2: 52 Positions x 3 Repeats (think=False, alternating blocks) ===", flush=True)
        blocks = [dataset[0:13], dataset[13:26], dataset[26:39], dataset[39:52]]
        for b_idx, block in enumerate(blocks):
            order = list(MODELS) if b_idx % 2 == 0 else list(reversed(MODELS))
            for m in order:
                unload_model(client, MODELS[1] if m == MODELS[0] else MODELS[0])
                # Warmup call (excluded from warm stats)
                _ = run_single_inference(client, m, block[0], think=False, keep_alive="10m")
                excluded_warmups += 1
                block_t0 = time.perf_counter()
                for case in block:
                    for rep in range(1, 4):
                        r = run_single_inference(client, m, case, think=False, keep_alive="10m")
                        r["repeat"] = rep
                        r["block"] = b_idx + 1
                        results["warm_52x3_runs"][m].append(r)
                ps_snap = read_ollama_ps()
                gpu_snap = read_nvidia_smi()
                ram_snap = read_ram_mb()
                results["warm_52x3_telemetry"][m].append(
                    {
                        "block": b_idx + 1,
                        "sampling_mode": "post_block_snapshot",
                        "block_wall_s": round(time.perf_counter() - block_t0, 2),
                        "ollama_ps": ps_snap,
                        "gpu": gpu_snap,
                        "ram": ram_snap,
                    }
                )
                print(
                    f"  Block {b_idx + 1} {m}: 39 runs done in {results['warm_52x3_telemetry'][m][-1]['block_wall_s']}s "
                    f"| temp={gpu_snap.get('gpu_temp_c')}C vram={gpu_snap.get('vram_used_mb')}MB",
                    flush=True,
                )
                RESULTS_PATH.write_text(json.dumps(results, indent=2), encoding="utf-8")

        # --- Stage 3: 10 diverse positions with think: true ---
        print("\n=== Stage 3: 10 Positions Thinking Mode Comparison (think=True) ===", flush=True)
        think_cats = [
            "opening_mistake",
            "middlegame_tactic",
            "missed_or_delayed_mate",
            "sacrifice_brilliant",
            "quiet_positional",
            "defensive",
            "endgame",
            "equal_moves",
            "hint_level4",
            "what_if",
        ]
        think_cases: list[dict[str, Any]] = []
        seen_t = set()
        for cat in think_cats:
            for c in dataset:
                if c["category"] == cat and c["id"] not in seen_t:
                    think_cases.append(c)
                    seen_t.add(c["id"])
                    break

        for half_idx, sub in enumerate((think_cases[0:5], think_cases[5:10])):
            order = list(MODELS) if half_idx % 2 == 0 else list(reversed(MODELS))
            for m in order:
                unload_model(client, MODELS[1] if m == MODELS[0] else MODELS[0])
                _ = run_single_inference(client, m, sub[0], think=False, keep_alive="10m")
                excluded_warmups += 1
                for c in sub:
                    r = run_single_inference(client, m, c, think=True, keep_alive="10m", timeout=240.0)
                    results["think_10_runs"][m].append(r)
                    print(
                        f"  Think {m} #{c['id']} ({c['category']}): total={r['total_s']}s "
                        f"think_chars={r['thinking_chars']} errs={r['errors']}",
                        flush=True,
                    )
        RESULTS_PATH.write_text(json.dumps(results, indent=2), encoding="utf-8")

        # --- Stage 4: 20 warm positions with Stockfish WASM simultaneously active ---
        print("\n=== Stage 4: 20 Warm Positions Under Active Stockfish Load (8 workers @ d=18) ===", flush=True)
        for m in MODELS:
            unload_model(client, m)

        sf_load_cases = dataset[:20]
        sf_proc = subprocess.Popen(
            ["node", str(Path(__file__).resolve().parent / "stockfish-bg-load.mjs"), "8", "18"],
            cwd=str(ROOT),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        try:
            time.sleep(3.0)
            cpu_a = read_cpu_times()
            time.sleep(1.5)
            cpu_b = read_cpu_times()
            sf_baseline_cpu = compute_cpu_percent(cpu_a, cpu_b)
            results["stockfish_active_telemetry"]["baseline_with_stockfish"] = {
                "cpu_pct": sf_baseline_cpu,
                **read_ram_mb(),
                **read_nvidia_smi(),
            }
            print(f"  Stockfish active baseline: CPU={sf_baseline_cpu}%", flush=True)

            # Alternate halves so thermal drift stays balanced under concurrent load too
            for half_idx, sub in enumerate((sf_load_cases[0:10], sf_load_cases[10:20])):
                order = list(MODELS) if half_idx % 2 == 0 else list(reversed(MODELS))
                for m in order:
                    unload_model(client, MODELS[1] if m == MODELS[0] else MODELS[0])
                    _ = run_single_inference(client, m, sub[0], think=False, keep_alive="10m")
                    excluded_warmups += 1
                    for c in sub:
                        r = run_single_inference(client, m, c, think=False, keep_alive="10m")
                        results["stockfish_active_20_runs"][m].append(r)
                    results["stockfish_active_telemetry"][f"half{half_idx + 1}_{m}"] = {
                        "sampling_mode": "post_half_snapshot",
                        "ollama_ps": read_ollama_ps(),
                        "gpu": read_nvidia_smi(),
                        "ram": read_ram_mb(),
                    }
                    print(
                        f"  SF-active half {half_idx + 1} {m}: 10 warm runs done | "
                        f"temp={results['stockfish_active_telemetry'][f'half{half_idx + 1}_{m}']['gpu'].get('gpu_temp_c')}C",
                        flush=True,
                    )
        finally:
            try:
                if sf_proc.stdin:
                    sf_proc.stdin.close()
                sf_proc.terminate()
                sf_proc.wait(timeout=5)
            except Exception:
                sf_proc.kill()

    # Accounting & Summaries
    cold_scored = len(results["cold_start"])
    warm_scored = sum(len(results["warm_52x3_runs"][m]) for m in MODELS)
    think_scored = sum(len(results["think_10_runs"][m]) for m in MODELS)
    sf_scored = sum(len(results["stockfish_active_20_runs"][m]) for m in MODELS)
    scored_total = cold_scored + warm_scored + think_scored + sf_scored
    results["accounting"] = {
        "scored_inferences": scored_total,
        "excluded_warmups": excluded_warmups,
        "total_inference_calls": scored_total + excluded_warmups,
        "by_stage": {
            "cold_start": {"scored": cold_scored, "warmups": 0},
            "warm_52x3": {"scored": warm_scored, "warmups": 8},
            "think_10": {"scored": think_scored, "warmups": 4},
            "stockfish_active_20": {"scored": sf_scored, "warmups": 4},
        },
    }
    results["summaries"] = {
        "warm_52x3_no_think": {m: summarize_runs(results["warm_52x3_runs"][m]) for m in MODELS},
        "think_10": {m: summarize_runs(results["think_10_runs"][m]) for m in MODELS},
        "stockfish_active_20_no_think": {
            m: summarize_runs(results["stockfish_active_20_runs"][m]) for m in MODELS
        },
    }
    results["finished_at"] = time.strftime("%Y-%m-%dT%H:%M:%S%z")
    RESULTS_PATH.write_text(json.dumps(results, indent=2), encoding="utf-8")

    blind_md, blind_key = build_blind_review(dataset, results["warm_52x3_runs"])
    BLIND_MD_PATH.write_text(blind_md, encoding="utf-8")
    BLIND_KEY_PATH.write_text(json.dumps(blind_key, indent=2), encoding="utf-8")

    print("\n=== Benchmark Complete ===", flush=True)
    print(json.dumps(results["summaries"], indent=2), flush=True)


if __name__ == "__main__":
    main()
