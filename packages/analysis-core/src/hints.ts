import { detectTacticalPatterns, inspectPositionForHint } from '@chesslens/chess-core';
import type { EngineScore, EvalResult, Side } from '@chesslens/shared-types';

export type HintTerminalReason = 'checkmate' | 'stalemate' | 'draw';

export interface DeterministicHint {
  fen: string;
  sideToMove: Side;
  isTerminal: boolean;
  terminalReason?: HintTerminalReason;
  unavailableReason?: 'unavailable';
  /** Level 1: Strategic or tactical direction without piece, origin, destination, or move. */
  themeHint: string;
  /** Level 2: Piece to move and its origin square without destination square. */
  pieceHint: {
    pieceName: string;
    originSquare: string;
    message: string;
  } | null;
  /** Level 3: Explains the tactical or strategic idea without naming the move or target square. */
  tacticalIdeaHint: string;
  /** Level 4: Full reveal with best move, squares, verified PV, and score. */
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
  isCapture: boolean;
  isCheck: boolean;
  isCastling: boolean;
  isPromotion: boolean;
  tacticalPatterns: string[];
}): string {
  const { side, score, isCapture, isCheck, isCastling, isPromotion, tacticalPatterns } = params;

  if (isMateForMover(score, side)) {
    return Math.abs(score.value) === 1
      ? 'There is an immediate checkmate available — look for a forcing finish.'
      : 'There is a forced checkmating sequence available — look for forcing moves.';
  }

  if (isPromotion) {
    return 'Look toward an advanced passed pawn push that can transform the game.';
  }

  if (isCastling) {
    return 'Prioritize king safety and connect your heavy pieces.';
  }

  const joined = tacticalPatterns.join(' ').toLowerCase();
  if (joined.includes('fork') || joined.includes('double')) {
    return 'Tactical direction: look for a double-attack motif against multiple targets.';
  }
  if (joined.includes('pin') || joined.includes('skewer')) {
    return 'Tactical direction: look along open files, ranks, or diagonals for a structural alignment.';
  }
  if (joined.includes('back-rank') || joined.includes('mate')) {
    return 'Tactical direction: exploit exposed king shelter or back-rank weaknesses.';
  }
  if (joined.includes('hanging')) {
    return 'Tactical direction: an enemy piece is loose or underdefended.';
  }

  if (isCheck) {
    return 'Tactical direction: look for an active, forcing check to seize the initiative.';
  }

  if (isCapture) {
    return 'Tactical direction: look for a favorable exchange or material gain.';
  }

  return 'Strategic direction: look for a quiet improving move that strengthens coordination or central control.';
}

function buildTacticalIdeaHint(params: {
  side: Side;
  score: EngineScore;
  isCapture: boolean;
  isCheck: boolean;
  isCastling: boolean;
  isPromotion: boolean;
  captured?: string;
  tacticalPatterns: string[];
}): string {
  const { side, score, isCapture, isCheck, isCastling, isPromotion, captured, tacticalPatterns } =
    params;

  if (isMateForMover(score, side)) {
    return Math.abs(score.value) === 1
      ? 'Deliver a direct checking blow that cuts off every escape square of the enemy king.'
      : 'Keep the enemy king under continuous forcing checks so it cannot escape the mating net.';
  }

  const joined = tacticalPatterns.join(' ').toLowerCase();
  if (joined.includes('fork') || joined.includes('double')) {
    return 'Place an attacking unit where it simultaneously threatens two valuable enemy targets so only one can be saved.';
  }
  if (joined.includes('pin') || joined.includes('skewer')) {
    return 'Attack through a pinned or aligned defender along the line so your opponent cannot safely step aside without losing material.';
  }
  if (joined.includes('back-rank') || joined.includes('mate')) {
    return 'Drive pressure toward the opponent’s restricted king shelter, turning their back-rank defenders into tactical targets.';
  }
  if (joined.includes('hanging')) {
    return captured
      ? `Exploit an undefended enemy ${PIECE_NAMES[captured]?.toLowerCase() ?? 'piece'} before your opponent has time to consolidate.`
      : 'Win material by targeting an unprotected piece or overloading the defender protecting it.';
  }

  if (isPromotion) {
    return 'Push your passed pawn forward to force promotion or tie down your opponent’s pieces to stopping it.';
  }

  if (isCastling) {
    return 'Tuck your king away from the center while simultaneously bringing a rook toward active central files.';
  }

  if (isCheck && isCapture) {
    return `Capture the enemy ${captured ? PIECE_NAMES[captured]?.toLowerCase() ?? 'unit' : 'unit'} with check, gaining both material and a free tempo.`;
  }

  if (isCheck) {
    return 'Deliver a tempo-gaining check that forces the enemy king or defenders onto a more awkward square before continuing your plan.';
  }

  if (isCapture) {
    return `Eliminate the vulnerable enemy ${captured ? PIECE_NAMES[captured]?.toLowerCase() ?? 'piece' : 'defender'} to win material cleanly or weaken their structure.`;
  }

  return 'Reposition your highlighted piece to control key central squares, deny opponent counterplay, and improve overall piece harmony.';
}

/**
 * Generate a 4-level deterministic Hint from a FEN and Stockfish EvalResult.
 * Levels 1, 2, and 3 require zero LLM calls and never name the best move or target square.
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
      tacticalIdeaHint: 'Checkmate is already on the board.',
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
      tacticalIdeaHint: 'Neither side has a legal move to continue.',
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
      tacticalIdeaHint: 'The position is drawn under chess rules.',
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
      tacticalIdeaHint: 'Waiting for Stockfish evaluation of this position...',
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
    isCapture: move.isCapture,
    isCheck: move.isCheck,
    isCastling,
    isPromotion,
    tacticalPatterns,
  });

  const tacticalIdeaHint = buildTacticalIdeaHint({
    side: sideToMove,
    score,
    isCapture: move.isCapture,
    isCheck: move.isCheck,
    isCastling,
    isPromotion,
    captured: move.captured,
    tacticalPatterns,
  });

  const pieceName = PIECE_NAMES[move.piece] ?? 'Piece';
  const pieceHint = {
    pieceName,
    originSquare: move.from,
    message: isCastling
      ? `Select your ${pieceName} on ${move.from} to improve king safety.`
      : `Look closely at moving your ${pieceName} on ${move.from}.`,
  };

  return {
    fen,
    sideToMove,
    isTerminal: false,
    themeHint,
    pieceHint,
    tacticalIdeaHint,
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
