import os

from app.core.config import settings
from app.providers.ai.ollama import OllamaProvider
from app.schemas.health import HealthResponse, NativeStockfishHealth, OllamaHealth


async def get_system_health() -> HealthResponse:
    provider = OllamaProvider(
        base_url=settings.ollama_base_url,
        model=settings.ollama_model,
        timeout=settings.request_timeout_seconds,
    )
    reachable, model_available = await provider.check_health()

    sf_path = settings.native_stockfish_path
    sf_available = bool(sf_path and os.path.exists(sf_path))

    return HealthResponse(
        status="ok",
        ollama=OllamaHealth(
            reachable=reachable,
            base_url=settings.ollama_base_url,
            configured_model=settings.ollama_model,
            model_available=model_available,
        ),
        native_stockfish=NativeStockfishHealth(
            available=sf_available,
            version="configured" if sf_available else None,
            max_threads=settings.engine_max_threads,
        ),
    )
