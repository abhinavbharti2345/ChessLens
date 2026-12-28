from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from app.services.system_service import (
    OllamaShutdownAction,
    handle_ollama_on_shutdown,
    schedule_process_exit,
    start_ollama_service,
)

router = APIRouter(prefix="/system", tags=["system"])

LOCAL_HOSTS = {"127.0.0.1", "::1", "localhost", "testclient"}


class ShutdownRequest(BaseModel):
    ollama_action: OllamaShutdownAction = "unload"
    model: str | None = None


@router.post("/shutdown")
async def shutdown_app(payload: ShutdownRequest, request: Request) -> dict[str, object]:
    client_host = request.client.host if request.client else None
    if client_host not in LOCAL_HOSTS:
        raise HTTPException(status_code=403, detail="Shutdown is restricted to localhost.")

    ollama_result = await handle_ollama_on_shutdown(payload.ollama_action, payload.model)
    schedule_process_exit()
    return {"status": "shutting_down", **ollama_result}


@router.post("/ollama/start")
async def start_ollama(request: Request) -> dict[str, object]:
    client_host = request.client.host if request.client else None
    if client_host not in LOCAL_HOSTS:
        raise HTTPException(status_code=403, detail="Localhost only.")
    return await start_ollama_service()
