from fastapi.testclient import TestClient

from app.api.v1.coach import trim_conversation_history
from app.main import app
from app.services.ai.coach_checker import (
    check_coach_response,
    strip_markdown_formatting,
    validate_moves_and_lines_in_text,
)

client = TestClient(app)


def test_coach_checker_ignores_markdown_bolding_and_catches_real_mismatches() -> None:
    case = {
        "fenBefore": "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
        "fenAfter": "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
        "move_context": {"winProbBefore": 52.0, "winProbAfter": 34.0},
    }
    llm_ctx = {
        "classification": "blunder",
        "evalBeforeText": "Position is equal (+0.15)",
        "evalAfterText": "Black is winning (-2.50)",
        "movingSide": "White",
    }

    assert strip_markdown_formatting("Classified as a **blunder** with `Nf3`.") == (
        "Classified as a blunder with Nf3."
    )
    # Bolded article or bolded classification word must NOT produce false mismatches
    assert (
        check_coach_response(
            case,
            llm_ctx,
            "This move is classified as a **blunder** because Black wins material.",
        )
        == []
    )
    assert (
        check_coach_response(
            case,
            {**llm_ctx, "classification": "inaccuracy"},
            "This move is classified as an **inaccuracy** (not a best move).",
        )
        == []
    )
    # Genuine wrong classification must still be caught
    errs = check_coach_response(
        case,
        llm_ctx,
        "This move is classified as a **good** move.",
    )
    assert "classification_mismatch:good!=blunder" in errs


def test_coach_checker_validates_sequential_moves_inside_lines() -> None:
    fen_start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
    # Legal 3-ply line: e4 e5 Nf3
    assert validate_moves_and_lines_in_text("Play 1. e4 e5 2. Nf3 here.", fen_start) == []
    # Illegal move inside a line (Black cannot play Qxe5 on move 1... after 1. e4)
    illegal = validate_moves_and_lines_in_text("Play 1. e4 Qxe5 2. Nf3 here.", fen_start)
    assert illegal == ["Qxe5"]


def test_trim_conversation_history_preserves_engine_facts_budget(monkeypatch) -> None:
    long_system = "S" * 3000
    engine_facts_user = "U" * 7000  # Leaves 1000 chars within MAX_TOTAL_INPUT_CHARS=11000
    turns = [
        {"role": "user", "content": "oldest " + ("A" * 800)},
        {"role": "assistant", "content": "middle " + ("B" * 400)},
        {"role": "user", "content": "recent question"},
    ]
    kept = trim_conversation_history(
        turns,
        system_prompt=long_system,
        user_prompt=engine_facts_user,
    )
    # Both recent and middle fit (15 + 407 = 422 <= 1000), oldest (807) is dropped
    assert [t["role"] for t in kept] == ["assistant", "user"]
    assert "recent question" in kept[-1]["content"]

    # Stream endpoint must preserve engine facts intact even with bulky conversation history
    captured: dict[str, object] = {}

    async def fake_stream_chat(self, system_prompt, user_prompt, conversation_history=None):
        captured["user_prompt"] = user_prompt
        captured["conversation_history"] = conversation_history
        yield "Ok"

    monkeypatch.setattr("app.providers.ai.ollama.OllamaProvider.stream_chat", fake_stream_chat)
    big_history = [{"role": "user", "content": "X" * 1800} for _ in range(6)]
    resp = client.post(
        "/api/v1/coach/stream",
        headers={"Origin": "http://localhost:5173"},
        json={
            "mode": "chat",
            "user_message": "Why?",
            "move_context": {"evalAfterText": "White is winning (+3.20)", "bestMoveSan": "Qh5"},
            "conversation_history": big_history,
        },
    )
    assert resp.status_code == 200
    assert "White is winning (+3.20)" in str(captured["user_prompt"])
    kept = captured["conversation_history"]
    assert isinstance(kept, list)
    assert sum(len(t["content"]) for t in kept) <= 6000
    assert len(kept) < len(big_history)
