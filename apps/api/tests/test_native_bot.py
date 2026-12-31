import asyncio
import gc
import json
import logging
import os
from contextlib import aclosing
from unittest.mock import patch
from uuid import uuid4

import chess
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.core.config import settings
from app.main import app
from app.schemas.coach import EngineAnalyzeRequest
from app.schemas.engine import BotSearchRequest
from app.services.engine.review_pool import MIB, NativeReviewPool
from app.services.engine.stockfish_service import NativeStockfishService

REAL = pytest.mark.skipif(not os.environ.get("STOCKFISH_SMOKE_BINARY"), reason="verified Stockfish required")
BASE = {"fen": chess.STARTING_FEN, "initial_fen": chess.STARTING_FEN, "depth": 1, "movetime_ms": 200,
        "multipv": 10, "skill_level": 0, "limit_strength": False}


def test_bot_route_validation_and_origin():
    path = f"/api/v1/engine/bot/{uuid4()}"
    with TestClient(app) as client:
        assert client.post(path, headers={"Origin": "https://external.example"}).status_code == 403
        for invalid in ({"hash_mb": 64}, {"threads": 2}, {"multipv": 11}, {"skill_level": 21},
                        {"limit_strength": True}, {"uci_elo": 1400}, {"movetime_ms": 3201},
                        {"command": "quit"}, {"initial_fen": None}, {"nodes": 100}):
            assert client.post(path + "/search", json=BASE | invalid).status_code == 422
        assert client.post(path + "/search", json=BASE).status_code == 409
        assert client.post(path + "/renew").status_code == 409


@REAL
def test_dedicated_bot_strength_history_and_isolation(monkeypatch, caplog):
    monkeypatch.setattr(settings, "native_stockfish_path", os.environ["STOCKFISH_SMOKE_BINARY"])
    caplog.set_level(logging.DEBUG, logger="chess.engine")

    async def run():
        pool = NativeReviewPool()
        lease = uuid4()
        with patch("app.services.engine.review_pool.available_memory_bytes", return_value=4096 * MIB):
            plan = await pool.start(lease, 8, purpose="bot")
            assert (plan["workers"], plan["threads"], plan["hashMb"]) == (1, 1, 32)
            with pytest.raises(HTTPException):
                await pool.start(uuid4(), 1)
        try:
            with pytest.raises(HTTPException), pool.live():
                pass
            with pytest.raises(HTTPException):
                pool.get_slot(lease, 0)
            await pool.release(lease)
            pool.renew_bot(lease)
            board = chess.Board()
            pids = set()
            for skill, elo, count in [(0, None, 10), (20, 1400, 3), (20, None, 3)]:
                request = BotSearchRequest(**(BASE | {
                    "fen": board.fen(), "moves": [m.uci() for m in board.move_stack],
                    "skill_level": skill, "limit_strength": elo is not None, "uci_elo": elo,
                    "multipv": count, "depth": 1 if not skill else 8}))
                frames = [(s.splitlines()[0], json.loads(s.splitlines()[1][6:]))
                          async for s in pool.stream(lease, 0, request)]
                assert frames[0][0] == "event: search" and frames[-1][0] == "event: result"
                pids.add(frames[0][1]["pid"])
                assert frames[0][1]["config"] == {"threads": 1, "hash_mb": 32, "multipv": count,
                                                  "skill_level": skill, "limit_strength": elo is not None, "uci_elo": elo}
                result = frames[-1][1]
                assert len(result["lines"]) == count
                board.push_uci(result["bestMoveUci"])
            assert len(pids) == 1
            worker = pool.get_slot(lease, 0, "bot").slots[0]
            assert worker._engine.config["UCI_LimitStrength"] is False
            assert worker._engine.config["Skill Level"] == 20
            assert "position startpos moves " in caplog.text
            assert "setoption name UCI_Elo value 1400" in caplog.text
            assert "setoption name Skill Level value 0" in caplog.text
            assert "setoption name UCI_LimitStrength value true" in caplog.text
            assert "setoption name UCI_LimitStrength value false" in caplog.text
            assert "go depth 8 movetime 200" in caplog.text
            for fen, sign in (("4k3/8/8/8/8/8/3Q4/4K3 w - - 0 1", 1),
                              ("4k3/3q4/8/8/8/8/8/4K3 b - - 0 1", -1)):
                request = BotSearchRequest(**(BASE | {"fen": fen, "initial_fen": fen, "depth": 5,
                                                     "multipv": 3, "skill_level": 20}))
                frames = [s async for s in pool.stream(lease, 0, request)]
                final = json.loads(frames[-1].splitlines()[1][6:])
                assert chess.Board(fen).parse_uci(final["bestMoveUci"])
                assert all(line["score"]["value"] * sign > 0 for line in final["lines"])
                assert all((line["wdl"]["win"] - line["wdl"]["loss"]) * sign > 0 for line in final["lines"])
        finally:
            await pool.release(lease, "bot")
        assert worker._engine is None
        with pytest.raises(HTTPException):
            pool.renew_bot(lease)
        live = NativeStockfishService()
        try:
            with pool.live():
                async with aclosing(live.events(EngineAnalyzeRequest(fen=board.fen(), depth=3), board)) as events:
                    name, ack = await anext(events)
                    assert name == "search" and ack["pid"] not in pids
                    assert not live._engine.config["UCI_LimitStrength"]
                    assert live._engine.config["Skill Level"] == 20
        finally:
            await live.shutdown()

    asyncio.run(run())


@REAL
def test_bot_crash_releases_lease_and_rejects_stale_search(monkeypatch):
    monkeypatch.setattr(settings, "native_stockfish_path", os.environ["STOCKFISH_SMOKE_BINARY"])

    async def run():
        pool = NativeReviewPool()
        lease = uuid4()
        with patch("app.services.engine.review_pool.available_memory_bytes", return_value=4096 * MIB):
            await pool.start(lease, 1, purpose="bot")
        worker = pool.get_slot(lease, 0, "bot").slots[0]
        try:
            async with aclosing(pool.stream(lease, 0, BotSearchRequest(**(BASE | {"depth": 18, "movetime_ms": 3200})))) as stream:
                assert (await anext(stream)).startswith("event: search")
                worker._transport.kill()
                messages = [line async for line in stream]
                assert messages[-1].startswith("event: error")
                assert not any(line.startswith("event: result") for line in messages)
        finally:
            await pool.release(lease, "bot")
        assert worker._engine is None
        with pytest.raises(HTTPException):
            pool.get_slot(lease, 0, "bot")

    asyncio.run(run())


@REAL
def test_released_search_drains_completion_future():
    async def run():
        loop = asyncio.get_running_loop()
        errors = []
        loop.set_exception_handler(lambda _, context: errors.append(context))
        for retire_first in (True, False):
            service = NativeStockfishService(os.environ["STOCKFISH_SMOKE_BINARY"])
            board = chess.Board()
            stream = service.events(EngineAnalyzeRequest(fen=board.fen(), depth=32), board)
            assert (await anext(stream))[0] == "search"
            if retire_first:
                await service.shutdown(retire=True)
            await stream.aclose()
            await service.shutdown(retire=True)
            del stream
            gc.collect()
            await asyncio.sleep(0.05)
        assert not errors

    asyncio.run(run())


@REAL
def test_bot_pool_release_drains_future_and_allows_immediate_reacquire(monkeypatch):
    monkeypatch.setattr(settings, "native_stockfish_path", os.environ["STOCKFISH_SMOKE_BINARY"])

    async def run():
        loop = asyncio.get_running_loop()
        errors = []
        loop.set_exception_handler(lambda _, context: errors.append(context))
        pool = NativeReviewPool()
        try:
            with patch("app.services.engine.review_pool.available_memory_bytes", return_value=4096 * MIB):
                for release_first in (True, False):
                    lease = uuid4()
                    await pool.start(lease, 1, purpose="bot")
                    stream = pool.stream(lease, 0, BotSearchRequest(**(BASE | {"depth": 18, "movetime_ms": 3200})))
                    assert (await anext(stream)).startswith("event: search")
                    if release_first:
                        await pool.release(lease, "bot")
                    await stream.aclose()
                    await pool.release(lease, "bot")
                    del stream
                    gc.collect()
                    await asyncio.sleep(0.05)

                next_lease = uuid4()
                plan = await pool.start(next_lease, 1, purpose="bot")
                assert plan["workers"] == 1
                await pool.release(next_lease, "bot")
        finally:
            await pool.shutdown()
        assert not errors

    asyncio.run(run())
