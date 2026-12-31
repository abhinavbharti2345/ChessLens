"""Own the persistent native UCI process and serialize its searches."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import platform
from collections.abc import AsyncGenerator
from contextlib import aclosing

import anyio
import chess
import chess.engine
from fastapi import HTTPException

from app.core.config import settings
from app.schemas.coach import EngineAnalyzeRequest
from app.schemas.engine import BotSearchRequest

logger = logging.getLogger(__name__)
ENGINE_ERRORS = (chess.engine.EngineError, OSError, TimeoutError)


class NativeStockfishService:
    def __init__(self, binary: str | None = None, network: str | None = None) -> None:
        self._lock = asyncio.Lock()
        self._engine: chess.engine.UciProtocol | None = None
        self._transport: asyncio.SubprocessTransport | None = None
        self._binary = binary
        self._network = network
        self._binary_stat = os.stat(binary) if binary else None
        self._retired = False

    @staticmethod
    async def resolve_binary() -> str:
        path = settings.native_stockfish_path
        if path and os.path.isdir(path):
            path = await asyncio.to_thread(NativeStockfishService._select_engine_build, path)
        if not path or not os.path.isfile(path):
            raise HTTPException(503, "Native Stockfish binary is not configured on this server.")
        return os.path.abspath(path)

    async def _get_engine(self) -> chess.engine.UciProtocol:
        if self._retired:
            raise HTTPException(409, "Native review worker was released.")
        if self._engine is not None and not self._engine.returncode.done():
            return self._engine
        self.close()
        path = self._binary or await self.resolve_binary()
        try:
            if self._binary_stat is not None:
                stat = os.stat(path)
                if (stat.st_size, stat.st_mtime_ns) != (self._binary_stat.st_size, self._binary_stat.st_mtime_ns):
                    raise HTTPException(503, "Native Stockfish changed while the review was running.")
            self._transport, self._engine = await asyncio.wait_for(
                chess.engine.popen_uci([os.path.abspath(path)]), timeout=10,
            )
            if self._retired:
                self.close()
                raise HTTPException(409, "Native review worker was released.")
            if not {"Threads", "Hash", "MultiPV"}.issubset(self._engine.options.keys()):
                self.close()
                raise HTTPException(503, "The configured engine lacks required Stockfish UCI options.")
            if self._network is not None:
                await asyncio.wait_for(self._engine.configure({"EvalFile": self._network}), timeout=10)
        except (chess.engine.EngineError, OSError, TimeoutError, NotImplementedError) as exc:
            logger.warning("Unable to start the configured native engine", exc_info=True)
            self.close()
            raise HTTPException(503, "Native Stockfish could not start.") from exc
        return self._engine

    @staticmethod
    def _select_engine_build(directory: str) -> str:
        """Choose the highest local build compatible with detected CPU flags."""
        candidates = {
            "avx512": ("stockfish-windows-x86-64-avx512.exe", "stockfish-x86-64-avx512"),
            "avx2": ("stockfish-windows-x86-64-avx2.exe", "stockfish-x86-64-avx2"),
            "bmi2": ("stockfish-windows-x86-64-bmi2.exe", "stockfish-x86-64-bmi2"),
            "sse41_popcnt": ("stockfish-windows-x86-64-sse41-popcnt.exe", "stockfish-x86-64-sse41-popcnt"),
        }
        flags: set[str] = set()
        try:
            import cpuinfo  # type: ignore[import-not-found]

            flags = set(cpuinfo.get_cpu_info().get("flags", []))
        except (ImportError, OSError, ValueError):
            pass
        compatible: list[str] = []
        if {"avx512f", "avx512bw", "avx512dq", "avx512vl"}.issubset(flags):
            compatible.extend(candidates["avx512"])
        if {"avx2", "bmi2"}.issubset(flags):
            compatible.extend(candidates["avx2"])
        if "bmi2" in flags:
            compatible.extend(candidates["bmi2"])
        if {"sse4_1", "popcnt"}.issubset(flags):
            compatible.extend(candidates["sse41_popcnt"])
        generic_names = (
            "stockfish-windows-x86-64-universal.exe" if platform.system() == "Windows" else "stockfish-ubuntu-x86-64-universal",
            "stockfish-windows-x86-64.exe",
            "stockfish-x86-64",
            "stockfish.exe" if platform.system() == "Windows" else "stockfish",
        )
        for name in (*compatible, *generic_names):
            candidate = os.path.join(directory, name)
            if os.path.isfile(candidate):
                return candidate
        return ""

    @staticmethod
    def validate_position(fen: str) -> chess.Board:
        try:
            board = chess.Board(fen)
        except ValueError as exc:
            raise HTTPException(422, "Invalid FEN.") from exc
        if not board.is_valid():
            raise HTTPException(422, "Invalid chess position.")
        return board

    @classmethod
    def request_board(cls, request: EngineAnalyzeRequest) -> chess.Board:
        target = cls.validate_position(request.fen)
        if request.initial_fen is None:
            if request.moves:
                raise HTTPException(422, "Move history requires a starting FEN.")
            return target
        board = cls.validate_position(request.initial_fen)
        try:
            for move in request.moves:
                board.push_uci(move)
        except ValueError as exc:
            raise HTTPException(422, "Illegal move in analysis history.") from exc
        if board.fen() != target.fen():
            raise HTTPException(422, "Move history does not reach the requested FEN.")
        return board

    @staticmethod
    def _budget(engine: chess.engine.UciProtocol, key: str, requested: int, ceiling: int) -> int:
        option = engine.options[key]
        minimum = option.min if option.min is not None else 1
        maximum = option.max if option.max is not None else ceiling
        effective = min(requested, ceiling, maximum)
        if effective < minimum:
            raise HTTPException(503, f"Configured {key} budget is below the engine minimum.")
        return effective

    async def events(self, request: EngineAnalyzeRequest, board: chess.Board) -> AsyncGenerator[tuple[str, dict], None]:
        async with self._lock:
            analysis: chess.engine.AnalysisResult | None = None
            try:
                loop = asyncio.get_running_loop()
                started = loop.time()
                engine = await self._get_engine()
                init_ms = (loop.time() - started) * 1000
                logical_cpus = os.cpu_count() or 1
                threads = self._budget(engine, "Threads", request.threads,
                                       min(settings.engine_max_threads, max(1, logical_cpus - 1)))
                hash_mb = self._budget(engine, "Hash", request.hash_mb, settings.engine_max_hash_mb)
                bot = isinstance(request, BotSearchRequest)
                multipv = self._budget(engine, "MultiPV", request.multipv, 10 if bot else 5)
                options: chess.engine.ConfigMapping = {"Threads": threads, "Hash": hash_mb}
                if bot:
                    options.update({"UCI_LimitStrength": request.limit_strength, "Skill Level": request.skill_level})
                    if request.uci_elo is not None:
                        options["UCI_Elo"] = request.uci_elo
                    if "UCI_AnalyseMode" in engine.options:
                        options["UCI_AnalyseMode"] = False
                    if not {"UCI_Elo", "UCI_LimitStrength", "Skill Level"}.issubset(engine.options.keys()):
                        raise HTTPException(503, "Stockfish does not support the required bot strength options.")
                    if (threads, hash_mb, multipv) != (1, 32, request.multipv):
                        raise HTTPException(503, "Stockfish cannot meet the bot search budget.")
                if "UCI_ShowWDL" in engine.options:
                    options["UCI_ShowWDL"] = True
                limit = chess.engine.Limit(
                    depth=request.depth,
                    nodes=request.nodes,
                    time=request.movetime_ms / 1000 if request.movetime_ms is not None else None,
                )
                # python-chess owns MultiPV and sends setoption only when its value changes.
                analysis = await asyncio.wait_for(
                    engine.analysis(board, limit, multipv=multipv, options=options), timeout=10,
                )
                config = {"threads": threads, "hash_mb": hash_mb, "multipv": multipv}
                if bot:
                    config.update({"skill_level": engine.config["Skill Level"],
                                   "limit_strength": engine.config["UCI_LimitStrength"],
                                   "uci_elo": engine.config["UCI_Elo"] if request.limit_strength else None})
                yield "search", {
                    "pid": self._transport.get_pid() if self._transport else None,
                    "init_ms": init_ms,
                    "config": config,
                }
                deadline = loop.time() + 300
                last_progress = -float("inf")
                latest: dict[int, dict] = {}
                history: list[dict] = []
                while True:
                    info = await asyncio.wait_for(analysis.next(), timeout=deadline - loop.time())
                    if info is None:
                        break
                    if "score" not in info or "pv" not in info:
                        continue
                    line = self._line(info)
                    if line["multipv"] == 1 and line["depth"] >= 6 and line["pvUci"]:
                        score = line["score"]
                        value = score["value"]
                        cp = max(-1500, min(1500, value)) if score["type"] == "cp" else (
                            1500 if value > 0 else -1500
                        )
                        history.append({"bestMove": line["pvUci"][0], "cpEquiv": cp})
                        history = history[-4:]
                    previous = latest.get(line["multipv"])
                    if previous is None or line["depth"] >= previous["depth"]:
                        latest[line["multipv"]] = line
                    if loop.time() - last_progress >= 0.1:
                        last_progress = loop.time()
                        yield "progress", {"lines": [latest[key] for key in sorted(latest)]}
                best = await analysis.wait()
                lines = [latest[key] for key in sorted(latest)]
                if best.move is None:
                    if any(board.legal_moves):
                        raise HTTPException(503, "Native Stockfish returned no move for a position with legal moves.")
                    score = {"type": "cp", "value": 0}
                    if board.is_checkmate():
                        score = {"type": "mate", "value": -1 if board.turn else 1, "isCheckmate": True}
                    lines = [{"multipv": 1, "depth": 0, "score": score, "pvUci": [], "nodes": 0, "nps": 0}]
                yield "result", {
                    "fen": request.fen, "depth": lines[0]["depth"] if lines else 0, "lines": lines,
                    "bestMoveUci": best.move.uci() if best.move else "", "source": "native",
                    "pv1History": history,
                }
            except asyncio.CancelledError:
                if analysis is None:
                    self.close()
                raise
            except ENGINE_ERRORS as exc:
                self.close()
                logger.warning("Native Stockfish search failed", exc_info=True)
                raise HTTPException(503, "Native Stockfish search failed.") from exc
            finally:
                if analysis is not None:
                    # A concurrent lease release may have cleared self._engine. The search
                    # still owns a completion future, even when its process has exited.
                    with anyio.CancelScope(shield=True):
                        try:
                            if not engine.returncode.done():
                                analysis.stop()
                            await asyncio.wait_for(analysis.wait(), timeout=1.5)
                        except ENGINE_ERRORS:
                            if self._engine is engine:
                                logger.warning("Native Stockfish did not finish its search", exc_info=True)
                                self.close()

    @staticmethod
    def _line(info: chess.engine.InfoDict) -> dict:
        score = info["score"].white()
        score_obj = {"type": "mate", "value": score.mate()} if score.is_mate() else {
            "type": "cp", "value": score.score(),
        }
        line = {
            "multipv": info.get("multipv", 1), "depth": info.get("depth", 0), "score": score_obj,
            "pvUci": [move.uci() for move in info["pv"]], "nodes": info.get("nodes", 0),
            "nps": info.get("nps", 0),
        }
        if "wdl" in info:
            wdl = info["wdl"].white()
            line["wdl"] = {"win": wdl.wins, "draw": wdl.draws, "loss": wdl.losses}
        return line

    def close(self) -> None:
        transport, self._transport = self._transport, None
        self._engine = None
        if transport is not None:
            transport.close()

    async def shutdown(self, *, retire: bool = False) -> None:
        self._retired = self._retired or retire
        engine = self._engine
        self.close()
        if engine is not None:
            try:
                await asyncio.wait_for(engine.returncode, timeout=2)
            except TimeoutError:
                logger.warning("Timed out waiting for the owned Stockfish process to exit")

    async def capabilities(self) -> dict[str, object]:
        async with self._lock:
            reused = self._engine is not None and not self._engine.returncode.done()
            try:
                engine = await self._get_engine()
            except HTTPException:
                return {"available": False, "version": None, "options": [], "supports_wdl": False}
            return {
                "reused": reused,
                "available": True, "version": engine.id.get("name"), "options": sorted(engine.options),
                "supports_wdl": "UCI_ShowWDL" in engine.options,
                "max_threads": self._budget(engine, "Threads", settings.engine_max_threads,
                                            max(1, (os.cpu_count() or 1) - 1)),
                "max_hash_mb": self._budget(engine, "Hash", settings.engine_max_hash_mb,
                                            settings.engine_max_hash_mb),
                "networks": {name: engine.options[name].default for name in ("EvalFile", "EvalFileSmall")
                             if name in engine.options},
                "pid": self._transport.get_pid() if self._transport else None,
            }

    async def stream_analysis(self, request: EngineAnalyzeRequest, board: chess.Board) -> AsyncGenerator[str, None]:
        try:
            async with aclosing(self.events(request, board)) as events:
                async for name, payload in events:
                    yield f"event: {name}\ndata: {json.dumps(payload, separators=(',', ':'))}\n\n"
        except HTTPException as exc:
            yield f"event: error\ndata: {json.dumps({'message': exc.detail})}\n\n"


native_stockfish_service = NativeStockfishService()
