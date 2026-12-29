from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

DEFAULT_NATIVE_REVIEW_RESERVE_MB = 2048


class Settings(BaseSettings):
    app_env: str = "development"
    allowed_origins: str = (
        "http://localhost:5173,http://127.0.0.1:5173,"
        "http://localhost:4173,http://127.0.0.1:4173,http://localhost:3000"
    )
    ollama_base_url: str = "http://localhost:11434"
    ollama_model: str = "qwen3:8b"
    request_timeout_seconds: float = 60.0
    native_stockfish_path: str = ""
    engine_max_threads: int = 4
    engine_max_hash_mb: int = 512
    native_review_max_workers: int = 8
    native_review_reserve_mb: int = Field(default=DEFAULT_NATIVE_REVIEW_RESERVE_MB, ge=1024)

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    @property
    def cors_origins(self) -> list[str]:
        return [o.strip() for o in self.allowed_origins.split(",") if o.strip()]


settings = Settings()
