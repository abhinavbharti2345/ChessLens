from fastapi import APIRouter

from app.schemas.health import HealthResponse
from app.services.ai.coach_service import get_system_health

router = APIRouter(prefix="/health", tags=["health"])


@router.get("", response_model=HealthResponse)
async def health_check() -> HealthResponse:
    return await get_system_health()
