import asyncio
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
from app.services.engine.review_pool import MIB, NativeReviewPool, worker_budget
from app.services.engine.stockfish_service import NativeStockfishService


def test_pool_budget_reserves_memory_cpu_and_aggregate_hash() -> None:
    assert worker_budget(4, 32, 6000 * MIB, 8, 512) == 4
    assert worker_budget(8, 32, 6000 * MIB, 8, 512) == 8
    assert worker_budget(8, 32, 3700 * MIB, 8, 512) == 4
    assert worker_budget(8, 4, 6000 * MIB, 8, 64) == 2
    assert worker_budget(8, 32, None, 8, 512) == 1
    assert worker_budget(8, 32, 2048 * MIB, 8, 512) == 0


def test_history_must_be_legal_and_reach_full_fen() -> None:
    board = chess.Board()
    for move in ["g1f3", "g8f6", "f3g1", "f6g8"] * 2:
        board.push_uci(move)
    request = EngineAnalyzeRequest(
        fen=board.fen(), initial_fen=chess.STARTING_FEN, moves=[m.uci() for m in board.move_stack],
    )
    assert NativeStockfishService.request_board(request).is_repetition(3)
    incorrect = request.model_copy(update={"fen": chess.STARTING_FEN})
    with pytest.raises(HTTPException) as error:
        NativeStockfishService.request_board(incorrect)
    assert error.value.status_code == 422
    with pytest.raises(HTTPException):
        NativeStockfishService.request_board(request.model_copy(update={"moves": ["e2e5"]}))


def test_native_review_route_rejects_remote_origin() -> None:
    with TestClient(app) as client:
        response = client.post(f"/api/v1/engine/review/{uuid4()}", headers={"Origin": "https://external.example"})
    assert response.status_code == 403


@pytest.mark.skipif(not os.environ.get("STOCKFISH_SMOKE_BINARY"), reason="verified native binary required")
def test_pool_real_workers_history_concurrency_recovery_and_cleanup(monkeypatch, caplog) -> None:
    monkeypatch.setattr(settings, "native_stockfish_path", os.environ["STOCKFISH_SMOKE_BINARY"])
    caplog.set_level(logging.DEBUG, logger="chess.engine")

    def frame(text: str):
        first, rest = text.split("\n", 1)
        return first.removeprefix("event: "), json.loads(rest.removeprefix("data: "))

    async def smoke():
        pool = NativeReviewPool()
        lease_id = uuid4()
        with pool.coach():
            with pytest.raises(HTTPException) as busy:
                await pool.start(lease_id, 2)
            assert busy.value.status_code == 409
        with patch("app.services.engine.review_pool.available_memory_bytes", return_value=8_000 * MIB):
            plan = await pool.start(lease_id, 2)
        assert plan["workers"] == 2
        assert len(plan["identity"]["build"]) == len(plan["identity"]["network"]) == 64
        try:
            with pytest.raises(HTTPException), pool.live():
                pass
            with pytest.raises(HTTPException), pool.coach():
                pass
            with pytest.raises(HTTPException):
                await pool.start(uuid4(), 2)
            with pytest.raises(HTTPException):
                pool.get_slot(lease_id, 2)

            board = chess.Board()
            board.push_uci("e2e4")
            request = EngineAnalyzeRequest(fen=board.fen(), initial_fen=chess.STARTING_FEN,
                                           moves=["e2e4"], depth=6, multipv=2)

            async def search(slot):
                return [frame(event) async for event in pool.stream(lease_id, slot, request)]

            first, other = await asyncio.gather(search(0), search(1))
            assert first[0][0] == other[0][0] == "search"
            assert first[0][1]["pid"] != other[0][1]["pid"]
            assert first[0][1]["init_ms"] > 0
            assert first[0][1]["config"] == {"threads": 1, "hash_mb": 32, "multipv": 2}
            assert first[-1][0] == other[-1][0] == "result"
            assert "position startpos moves e2e4" in caplog.text
            again = await search(0)
            assert again[0][1]["pid"] == first[0][1]["pid"]
            assert 0 <= again[0][1]["init_ms"] < first[0][1]["init_ms"]

            cycle = ["g1f3", "g8f6", "f3g1", "f6g8"] * 2
            repeated = chess.Board()
            for move in cycle:
                repeated.push_uci(move)
            history_request = EngineAnalyzeRequest(
                fen=repeated.fen(), initial_fen=chess.STARTING_FEN, moves=cycle, depth=4,
            )
            history_frames = [frame(event) async for event in pool.stream(lease_id, 1, history_request)]
            assert history_frames[-1][0] == "result"
            assert "position startpos moves " + " ".join(cycle) in caplog.text

            async with aclosing(pool.stream(lease_id, 0, request.model_copy(update={"depth": 18}))) as events:
                assert frame(await anext(events))[0] == "search"
                lease = pool._lease
                assert lease is not None
                transport = lease.slots[0]._transport
                assert transport is not None
                transport.kill()
                recovered = [frame(event) async for event in events]
                assert recovered[-1][0] == "result"
                assert any(name == "search" and data["pid"] != first[0][1]["pid"] for name, data in recovered)

            async with aclosing(pool.stream(lease_id, 0, request.model_copy(update={"depth": 30}))) as events:
                assert frame(await anext(events))[0] == "search"
                with pytest.raises(HTTPException):
                    pool.get_slot(lease_id, 0)
            followup = await search(0)
            assert followup[-1][0] == "result"
            for fen, expected in [
                ("7k/6Q1/5K2/8/8/8/8/8 b - - 0 1", {"type": "mate", "value": 1, "isCheckmate": True}),
                ("7k/5K2/6Q1/8/8/8/8/8 b - - 0 1", {"type": "cp", "value": 0}),
            ]:
                terminal = EngineAnalyzeRequest(fen=fen, initial_fen=fen, moves=[], depth=6)
                frames = [frame(event) async for event in pool.stream(lease_id, 1, terminal)]
                assert frames[-1][0] == "result"
                assert frames[-1][1]["bestMoveUci"] == ""
                assert frames[-1][1]["lines"][0]["score"] == expected
            owned = [slot._engine.returncode for slot in lease.slots if slot._engine]
            await pool.release(lease_id)
            assert all(future.done() for future in owned)
            with pytest.raises(HTTPException):
                pool.get_slot(lease_id, 0)
        finally:
            await pool.shutdown()

    asyncio.run(smoke())
