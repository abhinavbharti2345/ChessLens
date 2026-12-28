import os

import chess
import chess.engine
from fastapi import HTTPException

from app.core.config import settings


def analyze_fen_native(
    fen: str,
    depth: int,
    multipv: int,
    threads: int,
    hash_mb: int,
) -> dict:
    try:
        board = chess.Board(fen)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=f"Invalid FEN: {exc}") from exc

    sf_path = settings.native_stockfish_path
    if not sf_path or not os.path.exists(sf_path):
        raise HTTPException(
            status_code=503,
            detail="Native Stockfish binary is not configured on this server.",
        )

    safe_threads = min(threads, settings.engine_max_threads)
    safe_hash = min(hash_mb, settings.engine_max_hash_mb)

    with chess.engine.SimpleEngine.popen_uci(sf_path) as engine:
        engine.configure({"Threads": safe_threads, "Hash": safe_hash})
        infos = engine.analyse(
            board,
            chess.engine.Limit(depth=depth),
            multipv=multipv,
        )
        info_list = infos if isinstance(infos, list) else [infos]

        lines = []
        for idx, info in enumerate(info_list, start=1):
            score = info["score"].white()
            pv = [m.uci() for m in info.get("pv", [])]
            if score.is_mate():
                score_obj = {"type": "mate", "value": score.mate()}
            else:
                score_obj = {"type": "cp", "value": score.score() or 0}
            lines.append(
                {
                    "multipv": idx,
                    "depth": info.get("depth", depth),
                    "score": score_obj,
                    "pvUci": pv,
                }
            )

    return {
        "fen": fen,
        "depth": depth,
        "lines": lines,
        "source": "native",
    }
