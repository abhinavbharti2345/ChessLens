from pydantic import BaseModel


class OllamaHealth(BaseModel):
    reachable: bool
    base_url: str
    configured_model: str
    model_available: bool


class NativeStockfishHealth(BaseModel):
    available: bool
    version: str | None = None
    max_threads: int


class HealthResponse(BaseModel):
    status: str
    ollama: OllamaHealth
    native_stockfish: NativeStockfishHealth
