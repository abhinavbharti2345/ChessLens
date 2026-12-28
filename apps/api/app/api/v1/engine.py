from fastapi import APIRouter, Depends

from app.core.security import verify_local_origin
from app.schemas.coach import EngineAnalyzeRequest
from app.services.engine.stockfish_service import analyze_fen_native

router = APIRouter(
    prefix="/engine",
    tags=["engine"],
    dependencies=[Depends(verify_local_origin)],
)


@router.post("/analyze")
async def analyze_position(request: EngineAnalyzeRequest) -> dict:
    return analyze_fen_native(
        fen=request.fen,
        depth=request.depth,
        multipv=request.multipv,
        threads=request.threads,
        hash_mb=request.hash_mb,
    )
