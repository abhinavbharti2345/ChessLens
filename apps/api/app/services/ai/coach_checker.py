import re
from typing import Any

import chess

PIECE_NAME_TO_TYPE: dict[str, chess.PieceType] = {
    "pawn": chess.PAWN,
    "knight": chess.KNIGHT,
    "bishop": chess.BISHOP,
    "rook": chess.ROOK,
    "queen": chess.QUEEN,
    "king": chess.KING,
}

VALID_CLASSIFICATIONS = (
    "brilliant",
    "great",
    "best",
    "excellent",
    "good",
    "inaccuracy",
    "mistake",
    "blunder",
    "book",
    "forced",
)

_CLS_WORDS_PATTERN = "|".join(VALID_CLASSIFICATIONS)
_CLASSIFIED_AS_RE = re.compile(
    rf"\b(?<!not\s)classified\s+as\s+(?:(?:a|an|the)\s+)?['\"]?({_CLS_WORDS_PATTERN})\b"
)

_SAN_TOKEN_RE = re.compile(
    r"\b(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?|[a-h](?:x[a-h])?[1-8](?:=[QRBN])?[+#]?)\b"
)
_CONTINUATION_GAP_RE = re.compile(r"^[\s\d.,:;()\-→>*_`]*$")


def strip_markdown_formatting(text: str) -> str:
    """Remove inline Markdown bold/italic/code delimiters for clean reliability checks."""
    cleaned = text.replace("**", "").replace("__", "").replace("`", "")
    cleaned = re.sub(r"(?<!\w)\*|\*(?!\w)", "", cleaned)
    cleaned = re.sub(r"(?<!\w)_|_(?!\w)", "", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def validate_moves_and_lines_in_text(
    text: str, fen_after: str | None, fen_before: str | None = None
) -> list[str]:
    """Return any illegal SAN moves mentioned standalone or inside continuation lines."""
    if not fen_after and not fen_before:
        return []

    cleaned = strip_markdown_formatting(text)
    illegal: list[str] = []
    line_board: chess.Board | None = None
    last_end = 0

    for match in _SAN_TOKEN_RE.finditer(cleaned):
        token = match.group(1)
        start, end = match.span(1)
        gap = cleaned[last_end:start]
        continues_line = line_board is not None and bool(_CONTINUATION_GAP_RE.match(gap))

        legal = False
        if continues_line and line_board is not None:
            try:
                line_board.parse_san(token)
                line_board.push_san(token)
                legal = True
            except ValueError:
                line_board = None

        if not legal:
            for root_fen in (fen_after, fen_before):
                if not root_fen:
                    continue
                try:
                    b = chess.Board(root_fen)
                    b.push_san(token)
                    line_board = b
                    legal = True
                    break
                except ValueError:
                    continue

        if not legal:
            line_board = None
            illegal.append(token)

        last_end = end

    return illegal


def check_coach_response(
    case: dict[str, Any], llm_ctx: dict[str, Any] | None, text: str
) -> list[str]:
    """Validate AI coach text against Stockfish context and chess rules without Markdown false positives."""
    errors: list[str] = []
    if not llm_ctx:
        return errors

    cleaned = strip_markdown_formatting(text)
    lower = cleaned.lower()

    fen_before = case.get("fenBefore")
    fen_after = case.get("fenAfter")
    if fen_after:
        board_after = chess.Board(fen_after)
        board_before = chess.Board(fen_before) if fen_before else None
        for m in re.finditer(
            r"\b(pawn|knight|bishop|rook|queen|king)\s+on\s+([a-h][1-8])\b",
            lower,
        ):
            pname, sq_name = m.group(1), m.group(2)
            sq = chess.parse_square(sq_name)
            expected_type = PIECE_NAME_TO_TYPE[pname]
            p_after = board_after.piece_at(sq)
            p_before = board_before.piece_at(sq) if board_before else None
            on_after = p_after is not None and p_after.piece_type == expected_type
            on_before = p_before is not None and p_before.piece_type == expected_type
            if not on_after and not on_before:
                errors.append(f"wrong_square:{pname}_on_{sq_name}")

        illegal_moves = validate_moves_and_lines_in_text(text, fen_after, fen_before)
        for mv in illegal_moves:
            errors.append(f"illegal_move:{mv}")

    # Check false forced mate (ignore negations and evalBefore mate references)
    eval_after_text = str(llm_ctx.get("evalAfterText", "")).lower()
    eval_before_text = str(llm_ctx.get("evalBeforeText", "")).lower()
    if "forced mate" not in eval_after_text and "forced mate" not in eval_before_text:
        for fm in re.finditer(r"\bforced mate\b", lower):
            prefix = lower[max(0, fm.start() - 28) : fm.start()]
            if not re.search(
                r"(no|not|not a|without|rather than a|instead of a|than a)\s*$",
                prefix,
            ):
                errors.append("false_forced_mate")
                break

    # Check classification mismatch without markdown bolding/article backtracking
    cls = str(llm_ctx.get("classification", "")).lower()
    m_cls = _CLASSIFIED_AS_RE.search(lower)
    if m_cls and cls and m_cls.group(1) != cls:
        errors.append(f"classification_mismatch:{m_cls.group(1)}!={cls}")

    # Check wrong-side win-chance direction
    raw_ctx = case.get("move_context") or {}
    if "winProbAfter" in raw_ctx and "winProbBefore" in raw_ctx:
        wp_diff = raw_ctx["winProbAfter"] - raw_ctx["winProbBefore"]
        moving = str(llm_ctx.get("movingSide", "")).lower()
        if wp_diff < -1.0 and re.search(rf"increases? {moving}'s win", lower):
            errors.append("wrong_side:claimed_increase_on_drop")
        if wp_diff > 1.0 and re.search(rf"reduces? {moving}'s win", lower):
            errors.append("wrong_side:claimed_drop_on_increase")

    return errors
