from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from app.core.config import settings
from app.services.system_service import (
    OllamaShutdownAction,
    handle_ollama_on_shutdown,
    schedule_process_exit,
    start_ollama_service,
)

router = APIRouter(prefix="/system", tags=["system"])

LOCAL_HOSTS = {"127.0.0.1", "::1", "localhost", "testclient"}


def _verify_local_origin(request: Request) -> None:
    client_host = request.client.host if request.client else None
    if client_host not in LOCAL_HOSTS:
        raise HTTPException(status_code=403, detail="Restricted to localhost.")

    origin = request.headers.get("origin")
    if origin and origin not in settings.cors_origins:
        raise HTTPException(status_code=403, detail="Cross-origin system control is forbidden.")


class ShutdownRequest(BaseModel):
    ollama_action: OllamaShutdownAction = "unload"
    model: str | None = None


@router.post("/shutdown")
async def shutdown_app(payload: ShutdownRequest, request: Request) -> dict[str, object]:
    _verify_local_origin(request)
    ollama_result = await handle_ollama_on_shutdown(payload.ollama_action, payload.model)
    schedule_process_exit()
    return {"status": "shutting_down", **ollama_result}


@router.post("/ollama/start")
async def start_ollama(request: Request) -> dict[str, object]:
    _verify_local_origin(request)
    return await start_ollama_service()
