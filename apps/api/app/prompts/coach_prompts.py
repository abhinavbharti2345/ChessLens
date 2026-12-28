import json
from pathlib import Path

_SHARED_PROMPT_PATH = (
    Path(__file__).resolve().parents[4] / "packages" / "shared-config" / "src" / "coachPrompts.json"
)

_PROMPTS: dict[str, object] = json.loads(_SHARED_PROMPT_PATH.read_text(encoding="utf-8"))

COACH_SYSTEM_PROMPT: str = str(_PROMPTS["baseSystemPrompt"])
COACH_TEMPERATURE: float = float(_PROMPTS.get("temperature", 0.15))  # type: ignore[arg-type]
MODE_GUIDANCE: dict[str, str] = dict(_PROMPTS["modeGuidance"])  # type: ignore[arg-type]
SKILL_GUIDANCE: dict[str, str] = dict(_PROMPTS["skillGuidance"])  # type: ignore[arg-type]


def build_coach_system_prompt(skill_level: str, mode: str | None = None) -> str:
    guidance = SKILL_GUIDANCE.get(skill_level, SKILL_GUIDANCE["intermediate"])
    parts = [COACH_SYSTEM_PROMPT]
    if mode and mode in MODE_GUIDANCE:
        parts.append(f"Mode ({mode}): {MODE_GUIDANCE[mode]}")
    parts.append(f"Target player level ({skill_level}): {guidance}")
    return "\n\n".join(parts)
