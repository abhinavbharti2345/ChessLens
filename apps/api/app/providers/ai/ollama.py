import json
from collections.abc import AsyncIterator

import httpx

from app.prompts.coach_prompts import COACH_TEMPERATURE
from app.providers.ai.base import AIProviderBase


class OllamaProvider(AIProviderBase):
    """Default AIProvider implementation using local Ollama (Qwen3 8B)."""

    def __init__(self, base_url: str, model: str, timeout: float = 60.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.timeout = timeout

    async def check_health(self) -> tuple[bool, bool]:
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.get(f"{self.base_url}/api/tags")
                if resp.status_code != 200:
                    return False, False
                models = resp.json().get("models", [])
                prefix = self.model.split(":")[0]
                available = any(m.get("name", "").startswith(prefix) for m in models)
                return True, available
        except httpx.HTTPError:
            return False, False

    async def stream_chat(
        self,
        system_prompt: str,
        user_prompt: str,
        conversation_history: list[dict[str, str]] | None = None,
    ) -> AsyncIterator[str]:
        messages = [
            {"role": "system", "content": system_prompt},
            *(conversation_history or []),
            {"role": "user", "content": user_prompt},
        ]
        payload = {
            "model": self.model,
            "stream": True,
            "think": False,
            "options": {"temperature": COACH_TEMPERATURE, "num_ctx": 4096},
            "messages": messages,
        }
        async with (
            httpx.AsyncClient(timeout=self.timeout) as client,
            client.stream("POST", f"{self.base_url}/api/chat", json=payload) as resp,
        ):
            resp.raise_for_status()
            async for line in resp.aiter_lines():
                if not line:
                    continue
                data = json.loads(line)
                content = data.get("message", {}).get("content", "")
                if content:
                    yield content
