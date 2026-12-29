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
_SQUARE_NAME_ONLY_RE = re.compile(r"^[a-h][1-8]$")
_SQUARE_CONTEXT_PREFIX_RE = re.compile(
    r"(?:\b(?:on|to|at|from|via|into|onto|square|squares|file|rank|diagonal|protecting|defending|attacking|controls|control\s+of|eyeing|target|targets|targeting|toward|towards|over|along|and)\s*$|\b[a-h][1-8]\s*(?:or|,)\s*$)",
    re.IGNORECASE,
)
_SQUARE_CONTEXT_SUFFIX_RE = re.compile(
    r"^\s*(?:-\s*)?(?:pawn|square|knight|bishop|rook|queen|king)\b",
    re.IGNORECASE,
)
_CONTINUATION_GAP_RE = re.compile(
    r"^(?:[\s\d.,:;()\-→>*_`]|followed\s+by|then|into)*$",
    re.IGNORECASE,
)
_STRICT_CONTINUATION_GAP_RE = re.compile(
    r"^(?:[\s\d.:;()\-→>*_`]|followed\s+by|then|into)*$",
    re.IGNORECASE,
)
_MOVE_NUM_PREFIX_RE = re.compile(r"(?:^|[\s(])(\d+)\s*(\.\.\.|\.)\s*$")
_ENGINE_ATTRIBUTION_RE = re.compile(
    r"\b(?:stockfish|engine(?:'s)?|best\s+move|best\s+line|best\s+continuation|best\s+alternative|top\s+line|top\s+move|principal\s+variation|recommends?|recommended|suggests?|suggested)\b",
    re.IGNORECASE,
)
_PROPHYLACTIC_CUE_RE = re.compile(
    r"\b(?:prevents?|preventing|stops?|stopping|avoids?|avoiding|blocks?|blocking)\b[^.;]*$",
    re.IGNORECASE,
)


def _normalize_san(token: str) -> str:
    return token.rstrip("+#")


def check_markdown_formatting(text: str) -> list[str]:
    """Return formatting issues for non-empty responses without conflating empty outputs."""
    if not text.strip():
        return []
    issues: list[str] = []
    if text.count("**") % 2 != 0:
        issues.append("unbalanced_bold")
    if text.count("```") % 2 != 0:
        issues.append("unbalanced_code_fence")
    if text.count("`") % 2 != 0 and "```" not in text:
        issues.append("unbalanced_inline_code")
    if re.search(r"<(script|div|span|p|br|b|i|strong)\b", text, re.IGNORECASE):
        issues.append("raw_html_tag")
    return issues


def _is_square_reference(cleaned: str, start: int, end: int, token: str) -> bool:
    """Return True when a two-char coordinate like 'f7' is used as a square reference, not a pawn move."""
    if not _SQUARE_NAME_ONLY_RE.match(token):
        return False
    prefix = cleaned[max(0, start - 32) : start]
    suffix = cleaned[end : end + 16]
    return bool(
        _SQUARE_CONTEXT_PREFIX_RE.search(prefix) or _SQUARE_CONTEXT_SUFFIX_RE.match(suffix)
    )


def _build_stockfish_line_boards(
    fen_after: str | None,
    fen_before: str | None,
    llm_ctx: dict[str, Any] | None,
) -> list[chess.Board]:
    """Build intermediate legal boards along Stockfish bestLine and PVs from llm_ctx."""
    boards: list[chess.Board] = []
    if not llm_ctx:
        return boards

    if fen_before and llm_ctx.get("bestLineNumbered"):
        try:
            board = chess.Board(fen_before)
            for tok_m in _SAN_TOKEN_RE.finditer(str(llm_ctx["bestLineNumbered"])):
                try:
                    board.push_san(tok_m.group(1))
                    boards.append(board.copy())
                except ValueError:
                    break
        except ValueError:
            pass

    if fen_after:
        for pv in llm_ctx.get("principalVariations") or []:
            pv_str = str(pv.get("pvNumbered") or "")
            if not pv_str:
                continue
            try:
                board = chess.Board(fen_after)
                for tok_m in _SAN_TOKEN_RE.finditer(pv_str):
                    try:
                        board.push_san(tok_m.group(1))
                        boards.append(board.copy())
                    except ValueError:
                        break
            except ValueError:
                continue

    return boards


def collect_allowed_context_moves(case: dict[str, Any], llm_ctx: dict[str, Any] | None) -> set[str]:
    """Collect all normalized SAN tokens present in Stockfish move_context and chat history."""
    allowed: set[str] = set()
    if llm_ctx:
        for field in ("playerMoveSan", "bestMoveSan", "bestLineNumbered", "playedMoveSummary"):
            val = str(llm_ctx.get(field) or "")
            for m in _SAN_TOKEN_RE.finditer(val):
                allowed.add(_normalize_san(m.group(1)))
        for pv in llm_ctx.get("principalVariations") or []:
            val = str(pv.get("pvNumbered") or "")
            for m in _SAN_TOKEN_RE.finditer(val):
                allowed.add(_normalize_san(m.group(1)))
        for mv in llm_ctx.get("recentMoveHistorySan") or []:
            for m in _SAN_TOKEN_RE.finditer(str(mv)):
                allowed.add(_normalize_san(m.group(1)))
    if case.get("user_message"):
        for m in _SAN_TOKEN_RE.finditer(str(case["user_message"])):
            allowed.add(_normalize_san(m.group(1)))
    for turn in case.get("conversation_history") or []:
        for m in _SAN_TOKEN_RE.finditer(str(turn.get("content") or "")):
            allowed.add(_normalize_san(m.group(1)))
    return allowed


def _extract_clause(cleaned: str, start: int, end: int) -> str:
    """Return the local clause containing a matched token for engine attribution checks."""
    sep_pattern = re.compile(r"[.;!?]|,\s*(?:while|although|whereas|instead|but)\b", re.IGNORECASE)
    left = 0
    for m in sep_pattern.finditer(cleaned[:start]):
        left = m.end()
    right_m = sep_pattern.search(cleaned, pos=end)
    right = right_m.start() if right_m else len(cleaned)
    return cleaned[left:right]


def classify_non_context_moves(
    text: str, case: dict[str, Any], llm_ctx: dict[str, Any] | None
) -> tuple[list[str], list[str]]:
    """Split non-context legal moves into unsupported engine claims vs ungrounded alternatives."""
    allowed = collect_allowed_context_moves(case, llm_ctx)
    if not allowed:
        return [], []
    cleaned = strip_markdown_formatting(text)
    unsupported_engine: list[str] = []
    legal_alternatives: list[str] = []
    for m in _SAN_TOKEN_RE.finditer(cleaned):
        tok = m.group(1)
        if _normalize_san(tok) in allowed:
            continue
        if _is_square_reference(cleaned, m.start(1), m.end(1), tok):
            continue
        clause = _extract_clause(cleaned, m.start(1), m.end(1))
        prefix_in_clause = cleaned[max(0, m.start(1) - len(clause)) : m.start(1)]
        if _ENGINE_ATTRIBUTION_RE.search(clause) and not _PROPHYLACTIC_CUE_RE.search(prefix_in_clause):
            unsupported_engine.append(tok)
        else:
            legal_alternatives.append(tok)
    return unsupported_engine, legal_alternatives


def find_invented_moves(
    text: str, case: dict[str, Any], llm_ctx: dict[str, Any] | None
) -> list[str]:
    """Detect SAN moves mentioned in AI text that are absent from Stockfish/context moves."""
    unsupported, legal_alts = classify_non_context_moves(text, case, llm_ctx)
    return [*unsupported, *legal_alts]


def strip_markdown_formatting(text: str) -> str:
    """Remove inline Markdown bold/italic/code delimiters for clean reliability checks."""
    cleaned = text.replace("**", "").replace("__", "").replace("`", "")
    cleaned = re.sub(r"(?<!\w)\*|\*(?!\w)", "", cleaned)
    cleaned = re.sub(r"(?<!\w)_|_(?!\w)", "", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def validate_moves_and_lines_in_text(
    text: str,
    fen_after: str | None,
    fen_before: str | None = None,
    llm_ctx: dict[str, Any] | None = None,
) -> list[str]:
    """Return any illegal SAN moves mentioned standalone or inside continuation lines."""
    if not fen_after and not fen_before:
        return []

    cleaned = strip_markdown_formatting(text)
    sf_line_boards = _build_stockfish_line_boards(fen_after, fen_before, llm_ctx)
    illegal: list[str] = []
    line_board: chess.Board | None = None
    last_move_num: int | None = None
    last_end = 0

    for match in _SAN_TOKEN_RE.finditer(cleaned):
        token = match.group(1)
        start, end = match.span(1)
        if _is_square_reference(cleaned, start, end, token):
            continue
        gap = cleaned[last_end:start]
        continues_line = line_board is not None and bool(_CONTINUATION_GAP_RE.match(gap))
        strict_seq = line_board is not None and bool(_STRICT_CONTINUATION_GAP_RE.match(gap))

        mv_num_match = _MOVE_NUM_PREFIX_RE.search(gap)
        explicit_num = int(mv_num_match.group(1)) if mv_num_match else None
        explicit_dots = mv_num_match.group(2) if mv_num_match else None
        expected_turn = (
            (chess.WHITE if explicit_dots == "." else chess.BLACK)
            if explicit_dots is not None
            else None
        )

        # Restarting an equal/earlier move number starts a new variation from root boards
        restarts_earlier_branch = (
            explicit_num is not None and last_move_num is not None and explicit_num <= last_move_num
        )
        # Note: same fullmove transitions from White (N.) to Black (N...) cleanly
        if (
            restarts_earlier_branch
            and line_board is not None
            and expected_turn is not None
            and explicit_num == last_move_num
            and expected_turn == line_board.turn
        ):
            restarts_earlier_branch = False

        legal = False
        strict_rejected = False
        if continues_line and line_board is not None and not restarts_earlier_branch:
            turn_ok = expected_turn is None or expected_turn == line_board.turn
            if turn_ok:
                try:
                    line_board.parse_san(token)
                    line_board.push_san(token)
                    legal = True
                except ValueError:
                    line_board = None
            else:
                line_board = None

            if not legal and strict_seq and (explicit_num is not None or "," not in gap):
                # Do not mask an illegal continuation move inside an uninterrupted line by falling back to root FEN
                strict_rejected = True

        if not legal and not strict_rejected:
            for root_fen in (fen_after, fen_before):
                if not root_fen:
                    continue
                try:
                    b = chess.Board(root_fen)
                    if expected_turn is not None and b.turn != expected_turn:
                        continue
                    b.push_san(token)
                    line_board = b
                    legal = True
                    break
                except ValueError:
                    continue

        if not legal and not strict_rejected and sf_line_boards:
            for pv_board in sf_line_boards:
                try:
                    if expected_turn is not None and pv_board.turn != expected_turn:
                        continue
                    next_board = pv_board.copy()
                    next_board.push_san(token)
                    line_board = next_board
                    legal = True
                    break
                except ValueError:
                    continue

        if not legal:
            line_board = None
            last_move_num = None
            illegal.append(token)
        else:
            last_move_num = line_board.fullmove_number if line_board is not None else explicit_num

        last_end = end

    return illegal


def evaluate_coach_response(
    case: dict[str, Any], llm_ctx: dict[str, Any] | None, text: str
) -> dict[str, Any]:
    """Evaluate AI coach text separating empty responses, formatting issues, factual errors, and legal alternatives."""
    if not text.strip():
        return {
            "empty_response": True,
            "factual_errors": [],
            "legal_alternative_moves": [],
            "formatting_errors": [],
        }

    factual_errors: list[str] = []
    legal_alternative_moves: list[str] = []
    formatting_errors = check_markdown_formatting(text)

    if not llm_ctx:
        return {
            "empty_response": False,
            "factual_errors": factual_errors,
            "legal_alternative_moves": legal_alternative_moves,
            "formatting_errors": formatting_errors,
        }

    cleaned = strip_markdown_formatting(text)
    lower = cleaned.lower()

    fen_before = case.get("fenBefore")
    fen_after = case.get("fenAfter")
    if fen_after:
        board_after = chess.Board(fen_after)
        board_before = chess.Board(fen_before) if fen_before else None
        for m in re.finditer(
            r"\b(?:(white|black)(?:'s)?\s+)?(pawn|knight|bishop|rook|queen|king)\s+on\s+([a-h][1-8])\b",
            lower,
        ):
            color_str, pname, sq_name = m.group(1), m.group(2), m.group(3)
            sq = chess.parse_square(sq_name)
            expected_type = PIECE_NAME_TO_TYPE[pname]
            expected_color = (
                (chess.WHITE if color_str == "white" else chess.BLACK) if color_str else None
            )

            def _matches(piece: chess.Piece | None) -> bool:
                if piece is None or piece.piece_type != expected_type:
                    return False
                return expected_color is None or piece.color == expected_color

            p_after = board_after.piece_at(sq)
            p_before = board_before.piece_at(sq) if board_before else None
            if not _matches(p_after) and not _matches(p_before):
                prefix = f"{color_str}_" if color_str else ""
                factual_errors.append(f"wrong_square:{prefix}{pname}_on_{sq_name}")

        illegal_moves = validate_moves_and_lines_in_text(text, fen_after, fen_before, llm_ctx)
        for mv in illegal_moves:
            factual_errors.append(f"illegal_move:{mv}")
        unsupported_engine, legal_alts = classify_non_context_moves(text, case, llm_ctx)
        for mv in unsupported_engine:
            if mv not in illegal_moves:
                factual_errors.append(f"unsupported_engine_move:{mv}")
        for mv in legal_alts:
            if mv not in illegal_moves:
                legal_alternative_moves.append(f"legal_alternative_move:{mv}")

    # Check false forced mate (ignore negations and evalBefore mate references)
    eval_after_text = str(llm_ctx.get("evalAfterText", "")).lower()
    eval_before_text = str(llm_ctx.get("evalBeforeText", "")).lower()
    if "forced mate" not in eval_after_text and "forced mate" not in eval_before_text:
        for fm in re.finditer(r"\bforced mate\b", lower):
            prefix = lower[max(0, fm.start() - 28) : fm.start()]
            if not re.search(
                r"(?:no|not|not a|without|without any|rather than a|instead of a|than a)\s*$",
                prefix,
            ):
                factual_errors.append("false_forced_mate")
                break

    # Check classification mismatch without markdown bolding/article backtracking
    cls = str(llm_ctx.get("classification", "")).lower()
    m_cls = _CLASSIFIED_AS_RE.search(lower)
    if m_cls and cls and m_cls.group(1) != cls:
        factual_errors.append(f"classification_mismatch:{m_cls.group(1)}!={cls}")

    # Check wrong-side win-chance direction
    raw_ctx = case.get("move_context") or {}
    if "winProbAfter" in raw_ctx and "winProbBefore" in raw_ctx:
        wp_diff = raw_ctx["winProbAfter"] - raw_ctx["winProbBefore"]
        moving = str(llm_ctx.get("movingSide", "")).lower()
        if wp_diff < -1.0 and re.search(rf"increases? {moving}'s win", lower):
            factual_errors.append("wrong_side:claimed_increase_on_drop")
        if wp_diff > 1.0 and re.search(rf"reduces? {moving}'s win", lower):
            factual_errors.append("wrong_side:claimed_drop_on_increase")

    return {
        "empty_response": False,
        "factual_errors": factual_errors,
        "legal_alternative_moves": legal_alternative_moves,
        "formatting_errors": formatting_errors,
    }


def check_coach_response(
    case: dict[str, Any], llm_ctx: dict[str, Any] | None, text: str
) -> list[str]:
    """Validate AI coach text for factual errors (separately from legal alternatives and formatting)."""
    return list(evaluate_coach_response(case, llm_ctx, text)["factual_errors"])
