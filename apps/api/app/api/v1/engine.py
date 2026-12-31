from collections.abc import AsyncGenerator
from contextlib import aclosing
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.responses import StreamingResponse
from starlette.types import Send

from app.core.security import verify_local_origin
from app.schemas.coach import EngineAnalyzeRequest
from app.schemas.engine import BotSearchRequest
from app.services.engine.review_pool import native_review_pool
from app.services.engine.stockfish_service import native_stockfish_service

router = APIRouter(
    prefix="/engine",
    tags=["engine"],
    dependencies=[Depends(verify_local_origin)],
)


class EngineStream(StreamingResponse):
    def __init__(self, frames: AsyncGenerator[str, None]) -> None:
        self.frames = frames
        super().__init__(frames, media_type="text/event-stream",
                         headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    async def stream_response(self, send: Send) -> None:
        # Close even when the server detects a disconnect while sending a frame.
        async with aclosing(self.frames):
            await super().stream_response(send)


@router.get("/status")
async def native_engine_status() -> dict[str, object]:
    with native_review_pool.live():
        return await native_stockfish_service.capabilities()


@router.post("/analyze")
async def analyze_position(request: EngineAnalyzeRequest) -> dict:
    board = native_stockfish_service.request_board(request)
    with native_review_pool.live():
        async with aclosing(native_stockfish_service.events(request, board)) as events:
            async for event, payload in events:
                if event == "result":
                    return payload
    raise RuntimeError("Native analysis ended without a final result")


@router.post("/stream")
async def stream_position(request: EngineAnalyzeRequest) -> StreamingResponse:
    board = native_stockfish_service.request_board(request)

    async def frames() -> AsyncGenerator[str, None]:
        try:
            with native_review_pool.live():
                async with aclosing(native_stockfish_service.stream_analysis(request, board)) as events:
                    async for event in events:
                        yield event
        except HTTPException:
            yield 'event: error\ndata: {"message":"Native game review is using the local engine budget."}\n\n'

    return EngineStream(frames())


@router.get("/review/available")
async def review_available() -> dict:
    return {"available": await native_review_pool.available()}


@router.get("/review/identity")
async def review_identity() -> dict:
    return await native_review_pool.describe()


@router.post("/review/{lease_id}")
async def start_review(lease_id: UUID, workers: int = Query(4, ge=1, le=8)) -> dict:
    return await native_review_pool.start(lease_id, workers)


@router.delete("/review/{lease_id}", status_code=204)
async def stop_review(lease_id: UUID) -> Response:
    await native_review_pool.release(lease_id)
    return Response(status_code=204)


@router.post("/review/{lease_id}/{slot}")
async def stream_review(lease_id: UUID, slot: int, request: EngineAnalyzeRequest) -> StreamingResponse:
    if request.initial_fen is None or request.nodes is not None or request.movetime_ms is not None:
        raise HTTPException(422, "Native review requires PGN history and a depth-limited search.")
    native_review_pool.get_slot(lease_id, slot)
    native_stockfish_service.request_board(request)
    return EngineStream(native_review_pool.stream(lease_id, slot, request))


@router.post("/bot/{lease_id}")
async def start_bot(lease_id: UUID) -> dict:
    return await native_review_pool.start(lease_id, 1, purpose="bot")


@router.post("/bot/{lease_id}/renew", status_code=204)
async def renew_bot(lease_id: UUID) -> Response:
    native_review_pool.renew_bot(lease_id)
    return Response(status_code=204)


@router.delete("/bot/{lease_id}", status_code=204)
async def stop_bot(lease_id: UUID) -> Response:
    await native_review_pool.release(lease_id, "bot")
    return Response(status_code=204)


@router.post("/bot/{lease_id}/search")
async def stream_bot(lease_id: UUID, request: BotSearchRequest) -> StreamingResponse:
    native_review_pool.get_slot(lease_id, 0, "bot")
    native_stockfish_service.request_board(request)
    return EngineStream(native_review_pool.stream(lease_id, 0, request))
