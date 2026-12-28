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


MAX_HISTORY_CHARS = 6000


def trim_conversation_history(
    turns: list[dict[str, str]], max_chars: int = MAX_HISTORY_CHARS
) -> list[dict[str, str]]:
    """Keep the most recent turns that fit within the character budget for num_ctx=4096."""
    kept: list[dict[str, str]] = []
    used = 0
    for turn in reversed(turns):
        cost = len(turn.get("content", ""))
        if kept and used + cost > max_chars:
            break
        kept.append(turn)
        used += cost
    kept.reverse()
    return kept


@router.post("/stream")
async def stream_coach(request: CoachPromptRequest) -> StreamingResponse:
    provider = OllamaProvider(
        base_url=settings.ollama_base_url,
        model=settings.ollama_model,
        timeout=settings.request_timeout_seconds,
    )
    system_prompt = build_coach_system_prompt(request.skill_level, request.mode)
    history = trim_conversation_history(
        [turn.model_dump() for turn in request.conversation_history]
    )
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
