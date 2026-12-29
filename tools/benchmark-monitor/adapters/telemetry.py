"""Zero-dependency, non-blocking JSONL telemetry adapter for ChessLens benchmarks."""
from __future__ import annotations

import atexit
import json
import os
import subprocess
import sys
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def _git_info(cwd: str) -> tuple[str | None, str | None]:
    try:
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        branch = subprocess.run(
            ["git", "rev-parse", "--abbrev-ref", "HEAD"],
            cwd=cwd, capture_output=True, text=True, timeout=1.5, check=False, creationflags=flags,
        )
        commit = subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"],
            cwd=cwd, capture_output=True, text=True, timeout=1.5, check=False, creationflags=flags,
        )
        b = branch.stdout.strip() if branch.returncode == 0 and branch.stdout.strip() else None
        c = commit.stdout.strip() if commit.returncode == 0 and commit.stdout.strip() else None
        return b, c
    except Exception:
        return None, None


def _now_iso() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="milliseconds")


def _parse_fen_meta(fen: str | None) -> dict[str, Any]:
    if not fen or not isinstance(fen, str):
        return {}
    parts = fen.strip().split()
    side = None
    if len(parts) >= 2:
        side = "White" if parts[1] == "w" else ("Black" if parts[1] == "b" else None)
    move_num = None
    if len(parts) >= 6:
        try:
            move_num = int(parts[5])
        except ValueError:
            move_num = None
    return {"fen": fen.strip(), "side_to_move": side, "move_number": move_num}


def _default_runs_dir() -> Path:
    env_dir = os.environ.get("CHESSLENS_TELEMETRY_DIR")
    if env_dir:
        return Path(env_dir)
    here = Path(__file__).resolve()
    for parent in here.parents:
        candidate = parent / "tools" / "benchmark-monitor"
        if candidate.is_dir():
            return candidate / "runs"
    return here.parents[1] / "runs"


class BenchmarkTelemetry:
    """Append-only, fail-safe JSONL event emitter for any ChessLens benchmark."""

    def __init__(
        self,
        benchmark: str,
        benchmark_type: str = "custom",
        *,
        run_id: str | None = None,
        phase: str | None = None,
        total: int | None = None,
        output_file: str | Path | None = None,
        enabled: bool = True,
        agent: str | None = None,
        agent_session_id: str | None = None,
        script_name: str | None = None,
    ) -> None:
        self.benchmark = benchmark
        self.benchmark_type = benchmark_type
        self.run_id = run_id or f"{benchmark_type}-{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}-{uuid.uuid4().hex[:6]}"
        self.phase = phase
        self.enabled = enabled and os.environ.get("CHESSLENS_TELEMETRY_DISABLED", "").strip() not in {"1", "true", "yes"}
        raw_agent = agent if agent is not None else os.environ.get("CHESSLENS_BENCHMARK_AGENT", "")
        self.agent = raw_agent.strip() if raw_agent and raw_agent.strip() else "Unknown"
        raw_sid = agent_session_id if agent_session_id is not None else os.environ.get("CHESSLENS_AGENT_SESSION_ID", "")
        self.agent_session_id = raw_sid.strip() if raw_sid and raw_sid.strip() else None
        self.working_dir = os.getcwd()
        self.script_name = script_name or (Path(sys.argv[0]).name if sys.argv and sys.argv[0] else "python")
        self.pid = os.getpid()
        self.ppid = os.getppid()
        self.git_branch, self.git_commit = _git_info(self.working_dir)
        self.started_at = _now_iso()
        self._lock = threading.Lock()
        self._seq = 0
        self._warned = False
        self._closed = False
        self._started_monotonic = time.monotonic()
        self._stage: str | None = None
        self._total = int(total) if total is not None else 0
        self._completed = 0
        self._passed = 0
        self._failed = 0
        self._skipped = 0

        env_file = os.environ.get("CHESSLENS_TELEMETRY_FILE")
        if output_file is not None:
            self.path = Path(output_file)
        elif env_file:
            self.path = Path(env_file)
        else:
            self.path = _default_runs_dir() / f"{self.run_id}.jsonl"

        atexit.register(self._on_exit)

    def _on_exit(self) -> None:
        if not self._closed:
            self.run_cancelled(message="Process exited before run_done")

    def _counts(self) -> dict[str, int]:
        pending = max(0, self._total - self._completed) if self._total else 0
        return {
            "total": self._total,
            "completed": self._completed,
            "passed": self._passed,
            "failed": self._failed,
            "skipped": self._skipped,
            "pending": pending,
        }

    def emit(
        self,
        event: str,
        *,
        stage: str | None = None,
        severity: str = "info",
        variant: str | None = None,
        case_id: str | int | None = None,
        case_label: str | None = None,
        repeat: int | None = None,
        total_repeats: int | None = None,
        fen: str | None = None,
        move_number: int | None = None,
        side_to_move: str | None = None,
        san: str | None = None,
        uci: str | None = None,
        config: dict[str, Any] | None = None,
        metrics: dict[str, Any] | None = None,
        component: str | None = None,
        status: str | None = None,
        from_component: str | None = None,
        to_component: str | None = None,
        outcome: str | None = None,
        message: str | None = None,
        error: dict[str, Any] | None = None,
        extra: dict[str, Any] | None = None,
    ) -> None:
        if not self.enabled:
            return
        try:
            with self._lock:
                self._seq += 1
                if stage is not None:
                    self._stage = stage
                payload: dict[str, Any] = {
                    "v": 2,
                    "event_id": f"{self.run_id}-{self._seq:06d}",
                    "run_id": self.run_id,
                    "benchmark": self.benchmark,
                    "benchmark_type": self.benchmark_type,
                    "ts": _now_iso(),
                    "event": event,
                    "severity": severity,
                    "counts": self._counts(),
                }
                if self.phase is not None:
                    payload["phase"] = self.phase
                if self._stage is not None:
                    payload["stage"] = self._stage
                if variant is not None:
                    payload["variant"] = variant
                    payload["model"] = variant
                if case_id is not None:
                    payload["case_id"] = case_id
                if case_label is not None:
                    payload["case_label"] = case_label
                if repeat is not None:
                    payload["repeat"] = repeat
                if total_repeats is not None:
                    payload["total_repeats"] = total_repeats

                pos = _parse_fen_meta(fen)
                if move_number is not None:
                    pos["move_number"] = move_number
                if side_to_move is not None:
                    pos["side_to_move"] = side_to_move
                if san is not None:
                    pos["san"] = san
                if uci is not None:
                    pos["uci"] = uci
                if pos:
                    payload["position"] = pos

                if config:
                    payload["config"] = {k: v for k, v in config.items() if v is not None}
                if metrics:
                    payload["metrics"] = {k: v for k, v in metrics.items() if v is not None}
                if component is not None:
                    payload["component"] = component
                if status is not None:
                    payload["status"] = status
                if from_component is not None:
                    payload["from"] = from_component
                if to_component is not None:
                    payload["to"] = to_component
                if outcome is not None:
                    payload["outcome"] = outcome
                if message is not None:
                    payload["message"] = message
                if error is not None:
                    payload["error"] = error
                if extra:
                    payload.update(extra)

                self.path.parent.mkdir(parents=True, exist_ok=True)
                line = json.dumps(payload, separators=(",", ":"), ensure_ascii=False) + "\n"
                with self.path.open("a", encoding="utf-8") as fh:
                    fh.write(line)
        except Exception as exc:
            if not self._warned:
                self._warned = True
                print(f"[benchmark-telemetry] disabled after write error: {exc}", file=sys.stderr)

    def attribution(self) -> dict[str, Any]:
        return {
            "agent": self.agent,
            "agent_session_id": self.agent_session_id,
            "run_id": self.run_id,
            "git_branch": self.git_branch,
            "git_commit": self.git_commit,
            "working_dir": self.working_dir,
            "started_at": self.started_at,
            "script_name": self.script_name,
            "pid": self.pid,
            "ppid": self.ppid,
        }

    def run_start(self, *, total: int | None = None, config: dict[str, Any] | None = None, message: str = "Benchmark started") -> None:
        if total is not None:
            self._total = int(total)
        self._closed = False
        self.started_at = _now_iso()
        self.emit(
            "run_start",
            config=config,
            message=message,
            component="orchestrator",
            status="active",
            extra={"pid": self.pid, "ppid": self.ppid, "attribution": self.attribution()},
        )

    def stage_start(self, stage: str, *, message: str | None = None, config: dict[str, Any] | None = None) -> None:
        self.emit("stage_start", stage=stage, config=config, message=message or f"Stage started: {stage}")

    def stage_done(self, stage: str, *, message: str | None = None, metrics: dict[str, Any] | None = None) -> None:
        self.emit("stage_done", stage=stage, metrics=metrics, message=message or f"Stage completed: {stage}")

    def case_start(
        self,
        *,
        case_id: str | int,
        variant: str | None = None,
        stage: str | None = None,
        case_label: str | None = None,
        repeat: int | None = None,
        total_repeats: int | None = None,
        fen: str | None = None,
        san: str | None = None,
        uci: str | None = None,
        config: dict[str, Any] | None = None,
        message: str | None = None,
    ) -> None:
        self.emit(
            "case_start",
            stage=stage,
            variant=variant,
            case_id=case_id,
            case_label=case_label,
            repeat=repeat,
            total_repeats=total_repeats,
            fen=fen,
            san=san,
            uci=uci,
            config=config,
            message=message or f"Running case {case_id}",
        )

    def case_done(
        self,
        *,
        case_id: str | int,
        outcome: str = "passed",
        variant: str | None = None,
        stage: str | None = None,
        case_label: str | None = None,
        repeat: int | None = None,
        fen: str | None = None,
        san: str | None = None,
        uci: str | None = None,
        config: dict[str, Any] | None = None,
        metrics: dict[str, Any] | None = None,
        message: str | None = None,
        error: dict[str, Any] | None = None,
    ) -> None:
        with self._lock:
            self._completed += 1
            if outcome == "passed":
                self._passed += 1
            elif outcome == "failed":
                self._failed += 1
            elif outcome == "skipped":
                self._skipped += 1
        sev = "error" if outcome == "failed" else "info"
        self.emit(
            "case_done",
            stage=stage,
            severity=sev,
            variant=variant,
            case_id=case_id,
            case_label=case_label,
            repeat=repeat,
            fen=fen,
            san=san,
            uci=uci,
            config=config,
            metrics=metrics,
            outcome=outcome,
            message=message or f"Case {case_id} {outcome}",
            error=error,
        )

    def case_skipped(self, *, case_id: str | int, variant: str | None = None, stage: str | None = None, message: str | None = None) -> None:
        self.case_done(case_id=case_id, outcome="skipped", variant=variant, stage=stage, message=message or f"Case {case_id} skipped")

    def component_start(self, component: str, *, from_component: str | None = None, variant: str | None = None, message: str | None = None) -> None:
        self.emit("component_start", component=component, status="active", from_component=from_component, to_component=component if from_component else None, variant=variant, message=message)

    def component_done(self, component: str, *, to_component: str | None = None, variant: str | None = None, metrics: dict[str, Any] | None = None, message: str | None = None) -> None:
        self.emit("component_done", component=component, status="idle", from_component=component if to_component else None, to_component=to_component, variant=variant, metrics=metrics, message=message)

    def warning(self, message: str, *, case_id: str | int | None = None, variant: str | None = None) -> None:
        self.emit("warning", severity="warning", case_id=case_id, variant=variant, message=message)

    def error(self, message: str, *, code: str | None = None, case_id: str | int | None = None, variant: str | None = None) -> None:
        self.emit("error", severity="error", case_id=case_id, variant=variant, message=message, error={"code": code, "message": message})

    def run_done(self, *, metrics: dict[str, Any] | None = None, message: str = "Benchmark completed") -> None:
        self._closed = True
        elapsed_ms = round((time.monotonic() - self._started_monotonic) * 1000.0, 1)
        merged = {"elapsed_ms": elapsed_ms, **(metrics or {})}
        self.emit("run_done", metrics=merged, message=message, component="orchestrator", status="idle")

    def run_cancelled(self, *, message: str = "Benchmark cancelled") -> None:
        if self._closed:
            return
        self._closed = True
        elapsed_ms = round((time.monotonic() - self._started_monotonic) * 1000.0, 1)
        self.emit("run_cancelled", severity="warning", metrics={"elapsed_ms": elapsed_ms}, message=message, component="orchestrator", status="idle")
