SKILL_GUIDANCE: dict[str, str] = {
    "beginner": "Use simple, encouraging language. Focus on hanging pieces, basic checkmates, and development.",
    "intermediate": "Explain tactical motifs, pawn structure, king safety, and 2-3 move variations.",
    "advanced": "Discuss concrete variations, prophylaxis, piece activity, and endgame technique.",
    "master": "Be concise and variation-dense, focusing on subtle positional trade-offs.",
}

COACH_SYSTEM_PROMPT = (
    "You are ChessLens Coach. Stockfish evaluations provided in the JSON context are "
    "authoritative ground truth. Never invent evaluations or contradict Stockfish. "
    "Only cite legal moves from the position or provided principal variations. "
    "Keep move explanations concise (3-5 sentences)."
)


def build_coach_system_prompt(skill_level: str) -> str:
    guidance = SKILL_GUIDANCE.get(skill_level, SKILL_GUIDANCE["intermediate"])
    return f"{COACH_SYSTEM_PROMPT}\n\nTarget player level ({skill_level}): {guidance}"
