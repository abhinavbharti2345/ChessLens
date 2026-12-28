import asyncio
import os
import shutil
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Literal

import httpx

from app.core.config import settings

OllamaShutdownAction = Literal["unload", "stop", "keep"]


async def handle_ollama_on_shutdown(
    action: OllamaShutdownAction,
    model: str | None = None,
) -> dict[str, str]:
    """Unload the active model or terminate local Ollama processes based on user choice."""
    if action == "keep":
        return {"ollama": "kept"}

    target_model = model or settings.default_ai_model
    base_url = settings.ollama_base_url.rstrip("/")

    # Unload model from RAM/VRAM first (best-effort)
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            await client.post(
                f"{base_url}/api/generate",
                json={"model": target_model, "keep_alive": 0},
            )
    except Exception:
        pass

    if action == "unload":
        return {"ollama": "unloaded"}

    # Force-stop Ollama processes
    if sys.platform.startswith("win"):
        for image_name in ("ollama.exe", "ollama app.exe"):
            subprocess.run(
                ["taskkill", "/IM", image_name, "/F"],
                capture_output=True,
                check=False,
            )
    else:
        subprocess.run(["pkill", "-f", "ollama"], capture_output=True, check=False)

    return {"ollama": "stopped"}


def _find_ollama_executable() -> str | None:
    found = shutil.which("ollama")
    if found:
        return found
    if sys.platform.startswith("win"):
        local_app = os.environ.get("LOCALAPPDATA", "")
        candidate = Path(local_app) / "Programs" / "Ollama" / "ollama.exe"
        if candidate.is_file():
            return str(candidate)
    return None


async def _is_ollama_reachable(base_url: str) -> bool:
    try:
        async with httpx.AsyncClient(timeout=1.5) as client:
            res = await client.get(f"{base_url}/api/tags")
            return res.status_code == 200
    except Exception:
        return False


async def start_ollama_service() -> dict[str, object]:
    """Start `ollama serve` detached if not already listening on the configured URL."""
    base_url = settings.ollama_base_url.rstrip("/")
    if await _is_ollama_reachable(base_url):
        return {"status": "running", "already_running": True}

    exe = _find_ollama_executable()
    if not exe:
        return {"status": "unavailable", "detail": "Ollama executable not found on PATH."}

    popen_kwargs: dict[str, object] = {
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
        "stdin": subprocess.DEVNULL,
    }
    if sys.platform.startswith("win"):
        popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    else:
        popen_kwargs["start_new_session"] = True

    try:
        subprocess.Popen([exe, "serve"], **popen_kwargs)  # noqa: S603
    except OSError as exc:
        return {"status": "unavailable", "detail": f"Failed to start Ollama: {exc}"}

    for _ in range(20):
        await asyncio.sleep(0.3)
        if await _is_ollama_reachable(base_url):
            return {"status": "running", "already_running": False}

    return {"status": "starting", "detail": "Ollama launched and is still warming up."}


def schedule_process_exit(delay_seconds: float = 0.25) -> None:
    """Terminate the FastAPI process shortly after the HTTP response flushes."""

    def _exit() -> None:
        time.sleep(delay_seconds)
        try:
            os.kill(os.getpid(), signal.SIGTERM)
        except Exception:
            os._exit(0)

    threading.Thread(target=_exit, daemon=True).start()
