from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.core.security import verify_local_origin
from app.services.system_service import (
    OllamaShutdownAction,
    handle_ollama_on_shutdown,
    schedule_process_exit,
    start_ollama_service,
)

router = APIRouter(
    prefix="/system",
    tags=["system"],
    dependencies=[Depends(verify_local_origin)],
)


class ShutdownRequest(BaseModel):
    ollama_action: OllamaShutdownAction = "unload"
    model: str | None = None


@router.post("/shutdown")
async def shutdown_app(payload: ShutdownRequest) -> dict[str, object]:
    ollama_result = await handle_ollama_on_shutdown(payload.ollama_action, payload.model)
    schedule_process_exit()
    return {"status": "shutting_down", **ollama_result}


@router.post("/ollama/start")
async def start_ollama() -> dict[str, object]:
    return await start_ollama_service()
