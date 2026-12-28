from abc import ABC, abstractmethod
from collections.abc import AsyncIterator


class AIProviderBase(ABC):
    """Interchangeable AI provider interface for ChessLens coaching."""

    @abstractmethod
    async def check_health(self) -> tuple[bool, bool]:
        """Return (reachable, model_available)."""

    @abstractmethod
    async def stream_chat(
        self,
        system_prompt: str,
        user_prompt: str,
        conversation_history: list[dict[str, str]] | None = None,
    ) -> AsyncIterator[str]:
        """Yield streamed response text chunks."""
