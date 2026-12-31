import { ANALYSIS_THRESHOLDS } from '@chesslens/shared-config';
import {
  detectMaterialSacrifice,
  detectTacticalPatterns,
  type ParsedMove,
} from '@chesslens/chess-core';
import type {
  AnalyzedPly,
  EngineScore,
  EvalOrigin,
  EvalResult,
  GameResult,
  MoveClassification,
  Side,
} from '@chesslens/shared-types';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export {
  generateDeterministicHint,
  type DeterministicHint,
  type HintTerminalReason,
} from './hints';

export {
  resolvePlyEvalWithOrigin,
  selectAdaptivePass2Plies,
  type AdaptivePass2Plan,
  type AdaptivePass2Target,
  type EscalationReason,
} from './adaptive';

export function scoreToCentipawnEquiv(score: EngineScore): number {
  if (score.type === 'cp') {
    return clamp(score.value, -ANALYSIS_THRESHOLDS.CP_CLAMP, ANALYSIS_THRESHOLDS.CP_CLAMP);
  }
  if (score.value === 0) return 0;
  const sign = score.value > 0 ? 1 : -1;
  return clamp(sign * (10000 - 10 * Math.min(Math.abs(score.value), 99)), -1500, 1500);
}

/**
 * Converts a White-normalized EngineScore into White's Win% in [0, 100].
 */
export function scoreToWhiteWinProbability(score: EngineScore): number {
  if (score.type === 'mate') {
    if (score.value > 0) return 100.0;
    if (score.value < 0) return 0.0;
    return 50.0;
  }
  const cp = clamp(score.value, -ANALYSIS_THRESHOLDS.CP_CLAMP, ANALYSIS_THRESHOLDS.CP_CLAMP);
  return 100 / (1 + Math.exp(-ANALYSIS_THRESHOLDS.WIN_PROB_K * cp));
}

export function scoreToSideWinProbability(score: EngineScore, side: Side): number {
  const whiteWin = scoreToWhiteWinProbability(score);
  return side === 'w' ? whiteWin : 100 - whiteWin;
}

/**
 * Computes per-move accuracy in [0, 100] from Win Probability Loss (WPL).
 */
export function computeMoveAccuracy(winProbLoss: number): number {
  const wpl = Math.max(0, winProbLoss);
  const raw = 103.1668 * Math.exp(-0.04354 * wpl) - 3.1668;
  return clamp(raw, 0, 100);
}

/**
 * Arithmetic and harmonic mean blend for overall Game Accuracy in [0, 100].
 * (Floors individual move accuracies at 1.0 in the harmonic term to avoid collapse.)
 */
export function computeGameAccuracy(moveAccuracies: number[]): number {
  if (moveAccuracies.length === 0) return 100;
  const n = moveAccuracies.length;
  const arithmetic = moveAccuracies.reduce((acc, v) => acc + v, 0) / n;
  const harmonicDenom = moveAccuracies.reduce((acc, v) => acc + 1 / Math.max(1.0, v), 0);
  const harmonic = n / harmonicDenom;
  return Number(((arithmetic + harmonic) / 2).toFixed(1));
}

/**
 * Heuristic Estimated Performance Rating (EPR) based on opponent Elo, result, and accuracy.
 */
export function computeEstimatedPerformanceRating(params: {
  opponentElo?: number;
  result: GameResult;
  side: Side;
  gameAccuracy: number;
}): number {
  const opp = params.opponentElo ?? 1500;
  let score = 0.5;
  if (params.result === '1-0') score = params.side === 'w' ? 1 : 0;
  else if (params.result === '0-1') score = params.side === 'b' ? 1 : 0;

  const accOffset = (params.gameAccuracy - 75) * 12;
  const raw = opp + 400 * (score - 0.5) * 0.5 + accOffset;
  return Math.round(clamp(raw, 400, 3000));
}

function isMateForSide(score: EngineScore, side: Side): boolean {
  if (score.type !== 'mate') return false;
  return side === 'w' ? score.value > 0 : score.value < 0;
}

/**
 * Converts Stockfish attacker-move mate distance M (e.g. +M2 = mate on attacker's 2nd move)
 * into explicit half-moves (plies) remaining from the side-to-move's position.
 */
export function mateMovesToPlies(mateMoves: number, isAttackerTurn: boolean): number {
  const moves = Math.max(0, Math.abs(mateMoves));
  if (moves === 0) return 0;
  return isAttackerTurn ? Math.max(0, 2 * moves - 1) : 2 * moves;
}

function classifyDefendingMate(
  beforeMoves: number,
  afterMoves: number,
  isBestMove: boolean
): MoveClassification {
  if (isBestMove) return 'best';
  // Optimal defense maintains attacker move count (beforePlies=2*M -> afterPlies=2*M-1 after defender moves, i.e., afterMoves === beforeMoves)
  return afterMoves >= beforeMoves ? 'good' : 'inaccuracy';
}

function classifyAttackingMateDelay(
  beforeMoves: number,
  afterMoves: number,
  isDeliveredCheckmate: boolean
): MoveClassification {
  if (beforeMoves === 1 && !isDeliveredCheckmate) {
    return afterMoves > 2 ? 'mistake' : 'inaccuracy';
  }
  const optimalRemainingMoves = Math.max(0, beforeMoves - 1);
  if (beforeMoves > 1 && afterMoves < optimalRemainingMoves) {
    return 'best';
  }
  const delayMoves = afterMoves - optimalRemainingMoves;
  if (delayMoves >= 5) {
    return 'mistake';
  }
  if (delayMoves >= 2) {
    return 'inaccuracy';
  }
  return 'excellent';
}

/**
 * Classifies a move using Win% loss, CPL, MultiPV gap, sacrifice context, and mate edge cases.
 */
export function classifyMove(params: {
  side?: Side;
  isBook: boolean;
  legalMoveCount: number;
  isBestMove: boolean;
  winProbLoss: number;
  centipawnLoss: number;
  evalBefore?: EngineScore;
  evalAfter?: EngineScore;
  pvGapWpl?: number;
  isSacrifice?: boolean;
  winProbBefore?: number;
  winProbAfter?: number;
}): MoveClassification {
  if (params.isBook) return 'book';
  if (params.legalMoveCount === 1) return 'forced';

  const side = params.side ?? 'w';
  const { winProbLoss: wpl, centipawnLoss: cpl, evalBefore, evalAfter } = params;
  const winBefore = params.winProbBefore ?? 50;
  const winAfter = params.winProbAfter ?? 50;

  // Mate edge cases (ANALYSIS_ALGORITHMS.md §2.2, explicit move/ply semantics for White and Black)
  if (evalBefore && evalAfter) {
    const opp: Side = side === 'w' ? 'b' : 'w';

    // Walking into forced mate when position was playable
    if (winBefore >= 20 && isMateForSide(evalAfter, opp)) {
      return 'blunder';
    }

    // Delaying/managing mate when already in forced mate
    if (isMateForSide(evalBefore, opp) && isMateForSide(evalAfter, opp)) {
      return classifyDefendingMate(
        Math.abs(evalBefore.value),
        Math.abs(evalAfter.value),
        params.isBestMove
      );
    }

    // Delaying an available forced mate (never classify a non-best delayed forced mate as 'best')
    // Alternate mate-in-one moves that actually deliver checkmate are strictly tied for optimal ('best').
    if (isMateForSide(evalBefore, side) && isMateForSide(evalAfter, side) && !params.isBestMove) {
      if (evalAfter.type === 'mate' && evalAfter.isCheckmate) return 'best';
      return classifyAttackingMateDelay(
        Math.abs(evalBefore.value),
        Math.abs(evalAfter.value),
        false
      );
    }

    // Missing a forced mate
    if (isMateForSide(evalBefore, side) && !isMateForSide(evalAfter, side)) {
      if (winAfter >= 93) return 'inaccuracy';
      if (winAfter >= 85) return 'mistake';
      return 'blunder';
    }
  }

  if (
    params.isSacrifice &&
    wpl <= ANALYSIS_THRESHOLDS.BRILLIANT_MAX_WPL &&
    winBefore < ANALYSIS_THRESHOLDS.BRILLIANT_MAX_WIN_BEFORE &&
    winAfter >= ANALYSIS_THRESHOLDS.BRILLIANT_MIN_WIN_AFTER
  ) {
    return 'brilliant';
  }

  if (
    params.isBestMove &&
    wpl <= 1.0 &&
    (params.pvGapWpl ?? 0) >= ANALYSIS_THRESHOLDS.GREAT_MIN_PV_GAP_WPL
  ) {
    return 'great';
  }

  if (
    params.isBestMove ||
    (wpl <= ANALYSIS_THRESHOLDS.BEST_MAX_WPL && cpl <= ANALYSIS_THRESHOLDS.BEST_MAX_CPL)
  ) {
    return 'best';
  }

  if (wpl <= ANALYSIS_THRESHOLDS.EXCELLENT_MAX_WPL) return 'excellent';
  if (wpl <= ANALYSIS_THRESHOLDS.GOOD_MAX_WPL) return 'good';
  if (wpl <= ANALYSIS_THRESHOLDS.INACCURACY_MAX_WPL) return 'inaccuracy';
  if (wpl <= ANALYSIS_THRESHOLDS.MISTAKE_MAX_WPL) return 'mistake';
  return 'blunder';
}

/**
 * Detects whether a move genuinely sacrifices material by checking either:
 * 1. Opponent's best PV capture sequence in `evalAfter` yields a net material loss >= 150 cp, or
 * 2. The move leaves/exposes a non-pawn piece (N/B/R/Q) statically en prise.
 */
export function isMaterialSacrifice(move: ParsedMove, evalAfter: EvalResult): boolean {
  return detectMaterialSacrifice({
    fenBefore: move.fenBefore,
    fenAfter: move.fenAfter,
    side: move.side,
    moveTo: move.to,
    pvUci: evalAfter.lines[0]?.pvUci,
  });
}

export function analyzePly(params: {
  move: ParsedMove;
  evalBefore: EvalResult;
  evalAfter: EvalResult;
  isBook: boolean;
  legalMoveCount: number;
  evalOrigin?: EvalOrigin;
  analysisDepth?: number;
  passUsed?: 1 | 2;
}): AnalyzedPly {
  const { move, evalBefore, evalAfter, isBook, legalMoveCount, evalOrigin, analysisDepth, passUsed } = params;
  const isDeliveredCheckmate = move.san.endsWith('#');
  const scoreBefore = evalBefore.lines[0]?.score ?? { type: 'cp', value: 0 };
  const scoreAfter: EngineScore = isDeliveredCheckmate
    ? { type: 'mate', value: move.side === 'w' ? 1 : -1, isCheckmate: true }
    : (evalAfter.lines[0]?.score ?? { type: 'cp', value: 0 });

  const winProbBefore = scoreToSideWinProbability(scoreBefore, move.side);
  const winProbAfter = scoreToSideWinProbability(scoreAfter, move.side);
  const winProbLoss = Math.max(0, winProbBefore - winProbAfter);

  const cpBefore =
    move.side === 'w' ? scoreToCentipawnEquiv(scoreBefore) : -scoreToCentipawnEquiv(scoreBefore);
  const cpAfter =
    move.side === 'w' ? scoreToCentipawnEquiv(scoreAfter) : -scoreToCentipawnEquiv(scoreAfter);
  const centipawnLoss = Math.max(0, cpBefore - cpAfter);

  const pv2Score = evalBefore.lines[1]?.score;
  const pvGapWpl = pv2Score
    ? Math.max(0, winProbBefore - scoreToSideWinProbability(pv2Score, move.side))
    : 0;

  const isSacrifice = isMaterialSacrifice(move, evalAfter);

  const isBestMove = move.uci === evalBefore.bestMoveUci;

  const classification = classifyMove({
    side: move.side,
    isBook,
    legalMoveCount,
    isBestMove,
    winProbLoss,
    centipawnLoss,
    evalBefore: scoreBefore,
    evalAfter: scoreAfter,
    pvGapWpl,
    isSacrifice,
    winProbBefore,
    winProbAfter,
  });

  const accuracy = isBook || legalMoveCount === 1 ? 100 : computeMoveAccuracy(winProbLoss);

  return {
    ply: move.ply,
    moveNumber: move.moveNumber,
    side: move.side,
    san: move.san,
    uci: move.uci,
    fenBefore: move.fenBefore,
    fenAfter: move.fenAfter,
    evalBefore: scoreBefore,
    evalAfter: scoreAfter,
    winProbBefore,
    winProbAfter,
    winProbLoss,
    centipawnLoss,
    accuracy,
    classification,
    bestMoveUci: evalBefore.bestMoveUci,
    bestMoveSan: evalBefore.bestMoveSan,
    bestLineSan:
      evalBefore.lines[0]?.pvSan.slice(0, 6) ??
      (evalBefore.bestMoveSan ? [evalBefore.bestMoveSan] : []),
    tacticalPatterns: detectTacticalPatterns(move.fenAfter, scoreAfter),
    ...(evalOrigin ? { evalOrigin } : {}),
    ...(analysisDepth !== undefined ? { analysisDepth } : {}),
    ...(passUsed !== undefined ? { passUsed } : {}),
  };
}
