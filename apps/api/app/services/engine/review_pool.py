"""One bounded desktop review lease with one persistent UCI process per slot."""

import asyncio
import ctypes
import hashlib
import json
import os
from collections.abc import AsyncGenerator
from contextlib import aclosing, contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Literal
from uuid import UUID

from fastapi import HTTPException

from app.core.config import DEFAULT_NATIVE_REVIEW_RESERVE_MB, settings
from app.schemas.coach import EngineAnalyzeRequest
from app.schemas.engine import BotSearchRequest
from app.services.engine.stockfish_service import (
    NativeStockfishService,
    native_stockfish_service,
)

HASH_MB = 32
WORKER_RESERVATION_MB = 384
LEASE_IDLE_SECONDS = 45
MIB = 2**20


def available_memory_bytes() -> int | None:
    if os.name == "nt":
        class MemoryStatus(ctypes.Structure):
            _fields_ = [("length", ctypes.c_uint32), ("load", ctypes.c_uint32)] + [
                (name, ctypes.c_uint64) for name in (
                    "total_physical", "available_physical", "total_page", "available_page",
                    "total_virtual", "available_virtual", "extended",
                )
            ]

        status = MemoryStatus()
        status.length = ctypes.sizeof(status)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
            return status.available_physical
    else:
        try:
            for line in Path("/proc/meminfo").read_text(encoding="ascii").splitlines():
                if line.startswith("MemAvailable:"):
                    return int(line.split()[1]) * 1024
        except (OSError, ValueError):
            return None
    return None


def worker_budget(
    requested: int, cpus: int, available: int | None, max_workers: int, max_hash: int,
    reserve_mb: int = DEFAULT_NATIVE_REVIEW_RESERVE_MB,
) -> int:
    cpu_limit = max(1, cpus - max(2, cpus // 4))
    mem_limit = 1 if available is None else max(0, (available // MIB - reserve_mb) // WORKER_RESERVATION_MB)
    return max(0, min(requested, cpu_limit, mem_limit, max_workers, max_hash // HASH_MB, 8))


def digest_file(path: Path) -> str:
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


@dataclass
class CertifiedEngine:
    binary: str
    network: str
    signature: tuple[str, int, int]
    identity: dict[str, str]


@dataclass
class ReviewLease:
    id: UUID
    slots: list[NativeStockfishService]
    certified: CertifiedEngine
    directory: TemporaryDirectory
    purpose: Literal["review", "bot"] = "review"
    active: set[int] = field(default_factory=set)
    timer: asyncio.TimerHandle | None = None
    closing: bool = False


class NativeReviewPool:
    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        self._lease: ReviewLease | None = None
        self._live_users = 0
        self._coach_users = 0
        self._opening = False

    @property
    def reviewing(self) -> bool:
        return self._opening or self._lease is not None

    @contextmanager
    def live(self):
        if self.reviewing:
            raise HTTPException(409, "Native game review is using the local engine budget.")
        self._live_users += 1
        try:
            yield
        finally:
            self._live_users -= 1

    @contextmanager
    def coach(self):
        if self.reviewing:
            raise HTTPException(409, "Wait for native game review before starting Ollama.")
        self._coach_users += 1
        try:
            yield
        finally:
            self._coach_users -= 1

    def _budget(self, requested: int) -> int:
        count = worker_budget(requested, os.cpu_count() or 1, available_memory_bytes(),
                              settings.native_review_max_workers, settings.engine_max_hash_mb,
                              settings.native_review_reserve_mb)
        if count < 1:
            raise HTTPException(409, "There is insufficient free memory for native review.")
        return count

    @staticmethod
    def _fingerprint(binary: str) -> tuple[str, int, int]:
        stat = os.stat(binary)
        return binary, stat.st_size, stat.st_mtime_ns

    async def _certify(self, binary: str, directory: str) -> CertifiedEngine:
        signature = self._fingerprint(binary)
        # Run only the configured binary and Stockfish's fixed offline export command.
        network = Path(directory) / "review.nnue"
        proc = await asyncio.create_subprocess_exec(
            binary, "export_net", network.name, cwd=directory,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        )
        try:
            output, _ = await asyncio.wait_for(proc.communicate(), timeout=15)
        finally:
            if proc.returncode is None:
                proc.kill()
                await proc.wait()
        if proc.returncode != 0 or not network.is_file() or network.stat().st_size == 0:
            raise HTTPException(503, "The configured Stockfish cannot export its review network.")
        if any(p != network for p in Path(directory).glob("*.nnue")):
            raise HTTPException(503, "Native review requires a Stockfish build with one NNUE network.")
        # Pin the exact exported network for all slots, including any process restarted after a crash.
        version = output.decode(errors="replace").partition("\n")[0].split(" by ")[0].strip()
        if not version.startswith("Stockfish 19"):
            raise HTTPException(503, "Native review requires a Stockfish 19 build with a verifiable network.")
        build_hash, network_hash = await asyncio.gather(
            asyncio.to_thread(digest_file, Path(binary)), asyncio.to_thread(digest_file, network),
        )
        if self._fingerprint(binary) != signature:
            raise HTTPException(503, "Native Stockfish changed during verification.")
        return CertifiedEngine(binary, str(network), signature, {
            "source": "native", "build": build_hash, "network": network_hash, "label": version,
        })

    async def _inspect(self, directory: str) -> CertifiedEngine:
        try:
            return await self._certify(await NativeStockfishService.resolve_binary(), directory)
        except (OSError, TimeoutError, NotImplementedError) as exc:
            raise HTTPException(503, "Native review configuration could not be verified.") from exc

    async def available(self) -> bool:
        try:
            await NativeStockfishService.resolve_binary()
            return True
        except HTTPException:
            return False

    async def describe(self) -> dict:
        async with self._lock:
            if self.reviewing or self._coach_users:
                raise HTTPException(409, "The local engine budget is busy.")
            self._opening = True
            try:
                with TemporaryDirectory(prefix="chesslens-review-probe-") as directory:
                    certified = await self._inspect(directory)
                    return {"identity": certified.identity, "hashMb": HASH_MB, "threads": 1}
            finally:
                self._opening = False

    async def start(self, lease_id: UUID, requested: int, *, purpose: Literal["review", "bot"] = "review") -> dict:
        async with self._lock:
            if self.reviewing or self._coach_users:
                raise HTTPException(409, "Another local analysis or Ollama request is active.")
            directory = TemporaryDirectory(prefix="chesslens-review-")
            self._opening = True
            try:
                # The browser coordinator stops its live request before acquiring a review lease.
                for _ in range(20):
                    if not self._live_users:
                        break
                    await asyncio.sleep(0.05)
                if self._live_users:
                    raise HTTPException(409, "A live analysis is still using the native engine.")
                await native_stockfish_service.shutdown()
                count = self._budget(1 if purpose == "bot" else requested)
                certified = await self._inspect(directory.name)
                lease = ReviewLease(lease_id, [NativeStockfishService(certified.binary, certified.network)
                                               for _ in range(count)], certified, directory, purpose)
                self._lease = lease
                self._touch(lease)
                return {"identity": certified.identity, "workers": count, "hashMb": HASH_MB, "threads": 1}
            finally:
                self._opening = False
                if self._lease is None:
                    directory.cleanup()

    def _touch(self, lease: ReviewLease) -> None:
        if lease.timer:
            lease.timer.cancel()
        lease.timer = asyncio.get_running_loop().call_later(
            LEASE_IDLE_SECONDS, lambda: asyncio.create_task(self._expire(lease)),
        )

    async def _expire(self, lease: ReviewLease) -> None:
        async with self._lock:
            if self._lease is not lease:
                return
            if lease.active:
                self._touch(lease)
            else:
                await self._close(lease)

    async def release(self, lease_id: UUID, purpose: Literal["review", "bot"] = "review") -> None:
        async with self._lock:
            if self._lease and self._lease.id == lease_id and self._lease.purpose == purpose:
                await self._close(self._lease)

    def renew_bot(self, lease_id: UUID) -> None:
        lease = self._lease
        if not lease or lease.id != lease_id or lease.purpose != "bot" or lease.closing:
            raise HTTPException(409, "The bot session has expired.")
        self._touch(lease)

    async def shutdown(self) -> None:
        async with self._lock:
            if self._lease:
                await self._close(self._lease)

    async def _close(self, lease: ReviewLease) -> None:
        lease.closing = True
        if lease.timer:
            lease.timer.cancel()
        try:
            await asyncio.gather(*(slot.shutdown(retire=True) for slot in lease.slots))
        finally:
            self._lease = None
            lease.directory.cleanup()

    def get_slot(self, lease_id: UUID, slot: int, purpose: Literal["review", "bot"] = "review") -> ReviewLease:
        lease = self._lease
        if not lease or lease.id != lease_id or lease.purpose != purpose or lease.closing or not 0 <= slot < len(lease.slots):
            raise HTTPException(409, "The native review worker lease is no longer available.")
        if slot in lease.active:
            raise HTTPException(409, "This review worker already has a search.")
        return lease

    async def stream(self, lease_id: UUID, slot: int, request: EngineAnalyzeRequest) -> AsyncGenerator[str, None]:
        try:
            bot = isinstance(request, BotSearchRequest)
            lease = self.get_slot(lease_id, slot, "bot" if bot else "review")
            board = NativeStockfishService.request_board(request)
            if bot and (board.is_game_over() or board.is_repetition(3)):
                raise HTTPException(422, "The bot cannot move in a finished game.")
            lease.active.add(slot)
            self._touch(lease)
            try:
                bounded = request.model_copy(update={"hash_mb": HASH_MB, "threads": 1})
                for attempt in range(2):
                    try:
                        async with aclosing(lease.slots[slot].events(bounded, board)) as events:
                            async for event, payload in events:
                                if lease.closing:
                                    return
                                if event == "search" and not bot and payload["config"] != {
                                    "threads": 1, "hash_mb": HASH_MB, "multipv": request.multipv,
                                }:
                                    raise HTTPException(503, "Native engine did not apply the review search budget.")
                                yield f"event: {event}\ndata: {json.dumps(payload, separators=(',', ':'))}\n\n"
                        break
                    except HTTPException as exc:
                        if lease.closing:
                            return
                        if bot or attempt or exc.status_code != 503:
                            raise
            finally:
                lease.active.discard(slot)
                if self._lease is lease and not lease.closing:
                    self._touch(lease)
        except HTTPException as exc:
            yield f"event: error\ndata: {json.dumps({'message': exc.detail})}\n\n"


native_review_pool = NativeReviewPool()
