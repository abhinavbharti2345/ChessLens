import { detectTacticalPatterns, inspectPositionForHint } from '@chesslens/chess-core';
import type { EngineScore, EvalResult, Side } from '@chesslens/shared-types';

export type HintTerminalReason = 'checkmate' | 'stalemate' | 'draw';

export interface DeterministicHint {
  fen: string;
  sideToMove: Side;
  isTerminal: boolean;
  terminalReason?: HintTerminalReason;
  unavailableReason?: 'unavailable';
  /** Level 1: Strategic or tactical clue without piece, origin, destination, or move. */
  themeHint: string;
  /** Level 2: Piece to move and its origin square without destination. */
  pieceHint: {
    pieceName: string;
    originSquare: string;
    message: string;
  } | null;
  /** Level 3: Full reveal with best move, squares, PV, and score. */
  reveal: {
    bestMoveSan: string;
    bestMoveUci: string;
    from: string;
    to: string;
    promotion?: 'q' | 'r' | 'b' | 'n';
    pvSan: string[];
    score: EngineScore;
    isCapture: boolean;
    isCheck: boolean;
    isCastling: boolean;
    isPromotion: boolean;
  } | null;
}

const PIECE_NAMES: Record<string, string> = {
  p: 'Pawn',
  n: 'Knight',
  b: 'Bishop',
  r: 'Rook',
  q: 'Queen',
  k: 'King',
};

function isMateForMover(score: EngineScore, side: Side): boolean {
  if (score.type !== 'mate') return false;
  return side === 'w' ? score.value > 0 : score.value < 0;
}

function buildThemeHint(params: {
  side: Side;
  score: EngineScore;
  san: string;
  isCapture: boolean;
  isCheck: boolean;
  isCastling: boolean;
  isPromotion: boolean;
  tacticalPatterns: string[];
}): string {
  const { side, score, isCapture, isCheck, isCastling, isPromotion, tacticalPatterns } = params;

  if (isMateForMover(score, side)) {
    return Math.abs(score.value) === 1
      ? 'There is an immediate checkmate available — look for a forcing check.'
      : 'There is a forced checkmating sequence available — look for forcing checks.';
  }

  if (isPromotion) {
    return 'Look for a breakthrough that promotes an advanced passer into a stronger force.';
  }

  if (isCastling) {
    return 'Focus on improving shelter and activating your corner defenders in one tempo.';
  }

  const joined = tacticalPatterns.join(' ').toLowerCase();
  if (joined.includes('fork') || joined.includes('double')) {
    return 'Look for a double-attack motif that targets two weaknesses at once.';
  }
  if (joined.includes('pin') || joined.includes('skewer')) {
    return 'Look for a tactic that exploits an alignment along a file, rank, or diagonal.';
  }
  if (joined.includes('back-rank') || joined.includes('mate')) {
    return 'Look for a forcing line that exploits exposed back-rank or shelter weaknesses.';
  }
  if (joined.includes('hanging')) {
    return 'Look for an undefended target you can exploit right away.';
  }

  if (isCheck) {
    return 'Look for a forcing check that seizes the initiative.';
  }

  if (isCapture) {
    return 'Look for a favorable capture that wins material or removes a key defender.';
  }

  return 'No immediate tactic is required — look for a quiet move that improves coordination, central control, or shelter.';
}

/**
 * Generate a 3-level deterministic Hint from a FEN and Stockfish EvalResult.
 * Levels 1 and 2 require zero LLM calls.
 */
export function generateDeterministicHint(params: {
  fen: string;
  evalResult: EvalResult | null | undefined;
}): DeterministicHint {
  const { fen, evalResult } = params;
  const info = inspectPositionForHint(fen, evalResult?.bestMoveUci);
  const { sideToMove } = info;

  if (info.isCheckmate) {
    return {
      fen,
      sideToMove,
      isTerminal: true,
      terminalReason: 'checkmate',
      themeHint: 'The game is already over — checkmate has been delivered.',
      pieceHint: null,
      reveal: null,
    };
  }

  if (info.isStalemate) {
    return {
      fen,
      sideToMove,
      isTerminal: true,
      terminalReason: 'stalemate',
      themeHint: 'The game is over — stalemate (draw).',
      pieceHint: null,
      reveal: null,
    };
  }

  if (info.isDraw) {
    return {
      fen,
      sideToMove,
      isTerminal: true,
      terminalReason: 'draw',
      themeHint: 'The position is a terminal draw — no winning moves remain.',
      pieceHint: null,
      reveal: null,
    };
  }

  if (!evalResult || !evalResult.bestMoveUci || evalResult.lines.length === 0 || !info.move) {
    return {
      fen,
      sideToMove,
      isTerminal: false,
      unavailableReason: 'unavailable',
      themeHint: 'Waiting for Stockfish evaluation of this position...',
      pieceHint: null,
      reveal: null,
    };
  }

  const uci = evalResult.bestMoveUci;
  const move = info.move;
  const score = evalResult.lines[0]?.score ?? { type: 'cp', value: 0 };
  const pvSan = evalResult.lines[0]?.pvSan ?? [move.san];
  const isCastling = move.san === 'O-O' || move.san === 'O-O-O';
  const isPromotion = Boolean(move.promotion);
  const tacticalPatterns = detectTacticalPatterns(move.fenAfter, score);

  const themeHint = buildThemeHint({
    side: sideToMove,
    score,
    san: move.san,
    isCapture: move.isCapture,
    isCheck: move.isCheck,
    isCastling,
    isPromotion,
    tacticalPatterns,
  });

  const pieceName = PIECE_NAMES[move.piece] ?? 'Piece';
  const pieceHint = {
    pieceName,
    originSquare: move.from,
    message: isCastling
      ? `Move your ${pieceName} from ${move.from} to improve safety.`
      : `Consider moving your ${pieceName} on ${move.from}.`,
  };

  return {
    fen,
    sideToMove,
    isTerminal: false,
    themeHint,
    pieceHint,
    reveal: {
      bestMoveSan: move.san,
      bestMoveUci: uci,
      from: move.from,
      to: move.to,
      promotion: move.promotion,
      pvSan,
      score,
      isCapture: move.isCapture,
      isCheck: move.isCheck,
      isCastling,
      isPromotion,
    },
  };
}
