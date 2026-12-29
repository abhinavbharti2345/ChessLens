from fastapi.testclient import TestClient

from app.api.v1.coach import trim_conversation_history
from app.main import app
from app.services.ai.coach_checker import (
    check_coach_response,
    check_markdown_formatting,
    evaluate_coach_response,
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
            "This move is classified as a **blunder** because the pawn on e4 drops.",
        )
        == []
    )
    # Unsupported engine attribution must be flagged as a factual error, whereas legal alternative suggestions are separated
    ctx_with_lines = {
        **llm_ctx,
        "playerMoveSan": "e4",
        "bestMoveSan": "Nf3",
        "bestLineNumbered": "1. Nf3",
        "principalVariations": [],
    }
    unsupported_errs = check_coach_response(
        case,
        ctx_with_lines,
        "Stockfish recommends Bc4 as the best move.",
    )
    assert "unsupported_engine_move:Bc4" in unsupported_errs
    legal_alt_eval = evaluate_coach_response(
        case,
        ctx_with_lines,
        "Stockfish suggests Nf3, whereas Try playing Bc4 instead.",
    )
    assert legal_alt_eval["factual_errors"] == []
    assert "legal_alternative_move:Bc4" in legal_alt_eval["legal_alternative_moves"]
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


def test_coach_checker_ignores_square_refs_and_prose_split_stockfish_lines() -> None:
    case = {
        "fenBefore": "r1bqkb1r/ppp2ppp/2n5/3np1N1/2B5/8/PPPP1PPP/RNBQK2R w KQkq - 0 6",
        "fenAfter": "r1bqkb1r/ppp2Npp/2n5/3np3/2B5/8/PPPP1PPP/RNBQK2R b KQkq - 0 6",
        "move_context": {"winProbBefore": 59.5, "winProbAfter": 58.0},
    }
    llm_ctx = {
        "classification": "best",
        "evalBeforeText": "White is slightly better (+1.04)",
        "evalAfterText": "White is slightly better (+0.88)",
        "movingSide": "White",
        "playerMoveSan": "Nxf7",
        "bestMoveSan": "Nxf7",
        "bestLineNumbered": "6. Nxf7 Kxf7 7. Qf3+ Ke6 8. Nc3 Nb4",
        "principalVariations": [{"pvNumbered": "6... Kxf7 7. Qf3+ Ke6 8. Nc3 Nb4 9. O-O"}],
    }
    text = (
        "6. Nxf7 captures on f7 and exposes the king. After 6... Kxf7 followed by 7. Qf3+ "
        "White continues with 7... Ke6 8. Nc3 Nb4 9. O-O without any forced mate threats, "
        "targeting g2 or h1 next."
    )
    assert check_coach_response(case, llm_ctx, text) == []


def test_coach_checker_validates_sequential_moves_inside_lines() -> None:
    fen_start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
    # Legal 3-ply line: e4 e5 Nf3
    assert validate_moves_and_lines_in_text("Play 1. e4 e5 2. Nf3 here.", fen_start) == []
    # Illegal move inside a line (Black cannot play Qxe5 on move 1... after 1. e4)
    illegal = validate_moves_and_lines_in_text("Play 1. e4 Qxe5 2. Nf3 here.", fen_start)
    assert illegal == ["Qxe5"]

    # Advancing sequential move that is legal at root (Bb5 on ply 1) but illegal in line (4. Bb5 when bishop is already on b5)
    ruy_fen = "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3"
    assert validate_moves_and_lines_in_text("Play 3. Bb5 a6 4. Ba4.", ruy_fen) == []
    assert "Bb5" in validate_moves_and_lines_in_text("Play 3. Bb5 a6 4. Bb5.", ruy_fen)

    # Contradictory turn dots inside an advancing line (3... when White is to move) must fail
    assert "Bb5" in validate_moves_and_lines_in_text("Play 3... Bb5 a6.", ruy_fen)

    # Equal/earlier move number restarts cleanly as a branching alternative
    assert validate_moves_and_lines_in_text("Options are 3. Bb5 a6 or 3. Bc4 Bc5.", ruy_fen) == []


def test_coach_checker_color_specific_piece_square_and_failure_separation() -> None:
    case = {
        "fenBefore": "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
        "fenAfter": "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
        "move_context": {"winProbBefore": 52.0, "winProbAfter": 50.0},
    }
    llm_ctx = {
        "classification": "best",
        "evalBeforeText": "Position is equal (+0.15)",
        "evalAfterText": "Position is equal (+0.15)",
        "movingSide": "Black",
        "playerMoveSan": "e5",
        "bestMoveSan": "e5",
        "bestLineNumbered": "1... e5",
        "principalVariations": [],
    }
    # Correct color matches, opposite color on occupied square fails
    assert check_coach_response(case, llm_ctx, "Black's pawn on e5 controls the isolated e5 pawn.") == []
    errs = check_coach_response(case, llm_ctx, "White's pawn on e5 controls the center.")
    assert "wrong_square:white_pawn_on_e5" in errs

    # Empty response vs formatting failure vs factual failure are tracked independently
    empty_eval = evaluate_coach_response(case, llm_ctx, "   ")
    assert empty_eval["empty_response"] is True
    assert empty_eval["factual_errors"] == []
    assert empty_eval["formatting_errors"] == []

    fmt_eval = evaluate_coach_response(case, llm_ctx, "Black's move **e5 is solid.")
    assert fmt_eval["empty_response"] is False
    assert fmt_eval["factual_errors"] == []
    assert fmt_eval["formatting_errors"] == ["unbalanced_bold"]
    assert check_markdown_formatting("") == []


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
