from typing import Annotated, Literal

from pydantic import BaseModel, Field


class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=2000)


class CoachPromptRequest(BaseModel):
    mode: Literal[
        "explain_move",
        "what_if",
        "game_summary",
        "chat",
        "puzzle_hint",
        "training_plan",
    ]
    skill_level: Literal["beginner", "intermediate", "advanced", "master"] = "intermediate"
    user_message: str | None = Field(default=None, max_length=4000)
    move_context: dict | None = None
    conversation_history: list[ChatTurn] = Field(default_factory=list, max_length=12)


class EngineAnalyzeRequest(BaseModel):
    fen: str = Field(min_length=1, max_length=120, pattern=r"^[^\r\n]+$")
    depth: int = Field(default=18, ge=1, le=32)
    multipv: int = Field(default=3, ge=1, le=5)
    threads: int = Field(default=1, ge=1, le=16)
    hash_mb: int = Field(default=64, ge=16, le=1024)
    movetime_ms: int | None = Field(default=None, ge=50, le=300_000)
    nodes: int | None = Field(default=None, ge=1, le=1_000_000_000)
    initial_fen: str | None = Field(default=None, max_length=120, pattern=r"^[^\r\n]+$")
    moves: list[Annotated[str, Field(pattern=r"^[a-h][1-8][a-h][1-8][qrbn]?$")]] = Field(
        default_factory=list, max_length=4096
    )
