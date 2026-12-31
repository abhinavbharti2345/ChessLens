"""Only the bounded Play Bot controls are accepted by a bot lease."""
from typing import Literal, Self

from pydantic import ConfigDict, Field, model_validator

from app.schemas.coach import EngineAnalyzeRequest


class BotSearchRequest(EngineAnalyzeRequest):
    model_config = ConfigDict(extra="forbid", strict=True)
    initial_fen: str = Field(min_length=1, max_length=120, pattern=r"^[^\r\n]+$")
    depth: int = Field(ge=1, le=18)
    multipv: int = Field(ge=1, le=10)
    movetime_ms: int = Field(ge=50, le=3200)
    threads: Literal[1] = 1
    hash_mb: Literal[32] = 32
    nodes: None = None
    skill_level: int = Field(ge=0, le=20)
    limit_strength: bool
    uci_elo: int | None = Field(default=None, ge=1320, le=3190)

    @model_validator(mode="after")
    def validate_strength(self) -> Self:
        if self.limit_strength != (self.uci_elo is not None):
            raise ValueError("UCI_Elo is required only with UCI_LimitStrength.")
        if self.limit_strength and self.skill_level != 20:
            raise ValueError("Elo-limited searches require Skill Level 20.")
        return self
