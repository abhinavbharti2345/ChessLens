from collections.abc import AsyncGenerator
from contextlib import aclosing

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from starlette.types import Send

from app.core.security import verify_local_origin
from app.schemas.coach import EngineAnalyzeRequest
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
    return await native_stockfish_service.capabilities()


@router.post("/analyze")
async def analyze_position(request: EngineAnalyzeRequest) -> dict:
    board = native_stockfish_service.validate_position(request.fen)
    async with aclosing(native_stockfish_service.events(request, board)) as events:
        async for event, payload in events:
            if event == "result":
                return payload
    raise RuntimeError("Native analysis ended without a final result")


@router.post("/stream")
async def stream_position(request: EngineAnalyzeRequest) -> StreamingResponse:
    board = native_stockfish_service.validate_position(request.fen)
    return EngineStream(native_stockfish_service.stream_analysis(request, board))
