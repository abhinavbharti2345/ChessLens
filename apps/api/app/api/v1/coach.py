import json
from collections.abc import AsyncIterator

import httpx
from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse

from app.core.config import settings
from app.core.security import verify_local_origin
from app.prompts.coach_prompts import build_coach_system_prompt
from app.providers.ai.ollama import OllamaProvider
from app.schemas.coach import CoachPromptRequest

router = APIRouter(
    prefix="/coach",
    tags=["coach"],
    dependencies=[Depends(verify_local_origin)],
)


@router.post("/stream")
async def stream_coach(request: CoachPromptRequest) -> StreamingResponse:
    provider = OllamaProvider(
        base_url=settings.ollama_base_url,
        model=settings.ollama_model,
        timeout=settings.request_timeout_seconds,
    )
    system_prompt = build_coach_system_prompt(request.skill_level, request.mode)
    history = [turn.model_dump() for turn in request.conversation_history]
    user_prompt = json.dumps(
        {
            "mode": request.mode,
            "user_message": request.user_message,
            "move_context": request.move_context,
        }
    )

    async def event_stream() -> AsyncIterator[str]:
        try:
            async for chunk in provider.stream_chat(
                system_prompt, user_prompt, conversation_history=history
            ):
                yield f"event: token\ndata: {json.dumps({'text': chunk})}\n\n"
            yield f"event: done\ndata: {json.dumps({'model': settings.ollama_model})}\n\n"
        except (httpx.HTTPError, ValueError) as exc:
            err = {"code": "OLLAMA_UNAVAILABLE", "message": str(exc), "fallbackRecommended": True}
            yield f"event: error\ndata: {json.dumps(err)}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")
