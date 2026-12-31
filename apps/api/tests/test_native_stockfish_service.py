import asyncio
import os
from contextlib import aclosing
from types import SimpleNamespace

import chess
import pytest
from fastapi import HTTPException

from app.core.config import settings
from app.schemas.coach import EngineAnalyzeRequest
from app.services.engine.stockfish_service import NativeStockfishService


def test_native_fen_validation_rejects_invalid_positions() -> None:
    with pytest.raises(HTTPException) as error:
        NativeStockfishService.validate_position("not-a-fen")
    assert error.value.status_code == 422


def test_cpu_build_selection_uses_highest_detected_compatible_build(tmp_path, monkeypatch) -> None:
    avx2 = tmp_path / "stockfish-windows-x86-64-avx2.exe"
    generic = tmp_path / "stockfish-windows-x86-64.exe"
    avx2.touch()
    generic.touch()
    monkeypatch.setitem(
        __import__("sys").modules,
        "cpuinfo",
        SimpleNamespace(get_cpu_info=lambda: {"flags": ["avx2", "bmi2"]}),
    )

    assert NativeStockfishService._select_engine_build(str(tmp_path)) == str(avx2)


def test_cpu_build_selection_uses_generic_when_flags_are_unavailable(tmp_path, monkeypatch) -> None:
    generic = tmp_path / "stockfish-x86-64"
    generic.touch()
    monkeypatch.delitem(__import__("sys").modules, "cpuinfo", raising=False)
    monkeypatch.setattr("builtins.__import__", _import_without_cpuinfo)

    assert NativeStockfishService._select_engine_build(str(tmp_path)) == str(generic)


def test_events_rejects_no_move_on_playable_position_and_overrides_dummy_terminal_line(monkeypatch) -> None:
    class FakeAnalysis:
        def __init__(self, infos, best_move):
            self._infos = iter(infos)
            self._best = SimpleNamespace(move=best_move)

        async def next(self):
            return next(self._infos, None)

        async def wait(self):
            return self._best

        def stop(self):
            pass

    class FakeEngine:
        def __init__(self, analysis):
            self._analysis = analysis
            self.options = {
                "Threads": SimpleNamespace(min=1, max=8),
                "Hash": SimpleNamespace(min=1, max=1024),
                "MultiPV": SimpleNamespace(min=1, max=10),
            }
            self.returncode = asyncio.get_running_loop().create_future()

        async def analysis(self, board, limit, multipv, options):
            return self._analysis

    async def run() -> None:
        # 1. Playable position returning best.move=None must fail with HTTP 503
        service = NativeStockfishService()
        playable = chess.Board("4k3/8/8/8/8/8/8/4K2R w - - 0 1")
        fake_playable = FakeEngine(FakeAnalysis([], None))
        async def get_playable():
            return fake_playable
        monkeypatch.setattr(service, "_get_engine", get_playable)
        with pytest.raises(HTTPException) as exc:
            [f async for f in service.events(EngineAnalyzeRequest(fen=playable.fen(), depth=12, multipv=2), playable)]
        assert exc.value.status_code == 503

        # 2. Checkmate position returning dummy depth-0 cp-0 line must emit exact mate score
        mated = chess.Board("6Qk/6K1/8/8/8/8/8/8 b - - 0 1")
        dummy_info = {"multipv": 1, "depth": 0, "score": chess.engine.PovScore(chess.engine.Cp(0), chess.BLACK), "pv": []}
        fake_mate = FakeEngine(FakeAnalysis([dummy_info], None))
        async def get_mate():
            return fake_mate
        monkeypatch.setattr(service, "_get_engine", get_mate)
        frames = [f async for f in service.events(EngineAnalyzeRequest(fen=mated.fen(), depth=18, multipv=2), mated)]
        assert frames[-1][0] == "result"
        assert frames[-1][1]["bestMoveUci"] == ""
        assert frames[-1][1]["lines"][0]["score"] == {"type": "mate", "value": 1, "isCheckmate": True}

    asyncio.run(run())


def _import_without_cpuinfo(name, *args, **kwargs):
    if name == "cpuinfo":
        raise ImportError("cpuinfo unavailable")
    return _original_import(name, *args, **kwargs)


_original_import = __import__


@pytest.mark.skipif(not os.environ.get("STOCKFISH_SMOKE_BINARY"), reason="verified native binary required")
def test_real_stockfish_search_lifecycle(monkeypatch) -> None:
    monkeypatch.setattr(settings, "native_stockfish_path", os.environ["STOCKFISH_SMOKE_BINARY"])
    monkeypatch.setattr(settings, "engine_max_threads", 2)
    monkeypatch.setattr(settings, "engine_max_hash_mb", 32)

    async def smoke() -> None:
        service = NativeStockfishService()

        async def search(board, **options):
            request = EngineAnalyzeRequest(fen=board.fen(), **options)
            frames = [frame async for frame in service.events(request, board)]
            assert frames[0][0] == "search"
            assert frames[-1][0] == "result"
            result = frames[-1][1]
            assert chess.Move.from_uci(result["bestMoveUci"]) in board.legal_moves
            return frames[0][1], result

        try:
            queen_up = chess.Board("4k3/8/8/8/8/8/3Q4/4K3 w - - 0 1")
            status = await service.capabilities()
            assert status["available"] and status["supports_wdl"], status
            first, white = await search(queen_up, depth=5, multipv=3, hash_mb=128, threads=16)
            assert first["config"] == {"threads": 2, "hash_mb": 32, "multipv": 3}
            assert service._engine is not None
            assert service._engine.config["Threads"] == 2
            assert service._engine.config["Hash"] == 32
            assert len(white["lines"]) == 3
            assert white["lines"][0]["score"]["type"] == "cp"
            assert white["lines"][0]["score"]["value"] > 0
            assert white["lines"][0]["wdl"]["win"] > white["lines"][0]["wdl"]["loss"]
            second, black = await search(queen_up.mirror(), depth=5, multipv=1, hash_mb=16)
            assert second["pid"] == first["pid"] == status["pid"]
            assert second["config"] == {"threads": 1, "hash_mb": 16, "multipv": 1}
            assert service._engine.config["Threads"] == 1
            assert service._engine.config["Hash"] == 16
            assert len(black["lines"]) == 1
            assert black["lines"][0]["score"]["value"] < 0
            assert black["lines"][0]["wdl"]["win"] < black["lines"][0]["wdl"]["loss"]

            mate = chess.Board("7k/5K2/6Q1/8/8/8/8/8 w - - 0 1")
            for board, value in [(mate, 1), (mate.mirror(), -1)]:
                _, result = await search(board, depth=5, multipv=1)
                assert result["lines"][0]["score"] == {"type": "mate", "value": value}
            board = chess.Board()
            _, timed = await search(board, depth=32, multipv=1, movetime_ms=50)
            _, bounded = await search(board, depth=32, multipv=1, nodes=500)
            assert 0 < timed["depth"] < 32 and 0 < bounded["depth"] < 32

            request = EngineAnalyzeRequest(fen=board.fen(), depth=32, multipv=1)
            async with aclosing(service.events(request, board)) as stream:
                assert (await anext(stream))[0] == "search"
                assert (await anext(stream))[0] == "progress"
            reuse, _ = await asyncio.wait_for(search(board, depth=5, multipv=1), timeout=3)
            assert reuse["pid"] == first["pid"]

            async with aclosing(service.events(request, board)) as stream:
                assert (await anext(stream))[0] == "search"
                assert service._transport is not None
                service._transport.kill()
                with pytest.raises(HTTPException) as error:
                    async for _ in stream:
                        continue
                assert error.value.status_code == 503
            recovered, _ = await search(board, depth=5, multipv=1)
            assert recovered["pid"] != first["pid"]
            assert service._engine is not None
            engine_exit = service._engine.returncode
            await service.shutdown()
            assert engine_exit.done()
        finally:
            await service.shutdown()

    asyncio.run(smoke())
