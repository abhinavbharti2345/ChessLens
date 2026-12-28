from typing import Literal

from pydantic import BaseModel, Field


class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str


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
    user_message: str | None = None
    move_context: dict | None = None
    conversation_history: list[ChatTurn] = Field(default_factory=list)


class EngineAnalyzeRequest(BaseModel):
    fen: str
    depth: int = Field(default=18, ge=1, le=32)
    multipv: int = Field(default=3, ge=1, le=5)
    threads: int = Field(default=1, ge=1, le=16)
    hash_mb: int = Field(default=64, ge=16, le=1024)
