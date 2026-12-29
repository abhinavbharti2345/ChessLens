import { ADAPTIVE_ANALYSIS_DEFAULTS, ANALYSIS_THRESHOLDS } from '@chesslens/shared-config';
import type { ParsedMove } from '@chesslens/chess-core';
import type { AnalyzedPly, EvalResult, MoveClassification } from '@chesslens/shared-types';
import { analyzePly } from './index';

export type EscalationReason =
  | 'eval_swing'
  | 'threshold_boundary'
  | 'sacrifice_candidate'
  | 'great_candidate'
  | 'mate_or_extreme_eval'
  | 'search_instability'
  | 'forcing_move';

export interface AdaptivePass2Target {
  ply: number;
  fen: string;
  requiredDepth: number;
  requiredMultiPV: number;
  reasons: EscalationReason[];
}

export interface AdaptivePass2Plan {
  pass1Plies: AnalyzedPly[];
  flaggedMovePlies: number[];
  reasonsByMovePly: Record<number, EscalationReason[]>;
  pass2Targets: AdaptivePass2Target[];
  summary: {
    totalMoves: number;
    totalRequiredPositions: number;
    pass2PositionCount: number;
    escalatedMoveCount: number;
    savedPositions: number;
  };
}

function isNearClassificationThreshold(wpl: number, cpl: number): boolean {
  if (wpl >= 0.25 && wpl <= 0.85) return true;
  if (wpl <= ANALYSIS_THRESHOLDS.BEST_MAX_WPL && cpl >= 6 && cpl <= 15) return true;
  if (wpl >= 1.5 && wpl <= 2.5) return true;
  if (wpl >= 4.2 && wpl <= 5.8) return true;
  if (wpl >= 8.5 && wpl <= 11.5) return true;
  if (wpl >= 18.0 && wpl <= 22.0) return true;
  return false;
}

function buildPass2NeutralEval(fen: string): EvalResult {
  return {
    fen,
    normalizedFen: fen,
    depth: 0,
    lines: [
      {
        multipv: 1,
        depth: 0,
        score: { type: 'cp', value: 0 },
        pvUci: [],
        pvSan: [],
        nodes: 0,
        nps: 0,
      },
    ],
    bestMoveUci: '',
    bestMoveSan: '',
    timestamp: 0,
    source: 'wasm-st',
  };
}

/**
 * Resolves `evalAfter` safely for a ply, carrying forward `evalBefore` for skipped forced moves
 * while tagging provenance clearly so carried-forward evals are never mistaken for fresh searches.
 */
export function resolvePlyEvalWithOrigin(params: {
  evalsByPly: Map<number, EvalResult>;
  searchOriginsByPly?: Map<number, 'searched' | 'cached'>;
  move: ParsedMove;
  legalMoveCount: number;
  isDrawAfter?: boolean;
}): {
  evalBefore: EvalResult;
  evalAfter: EvalResult;
  evalOrigin: 'searched' | 'cached' | 'carried_forward' | 'neutral_fallback';
} {
  const { evalsByPly, searchOriginsByPly, move, legalMoveCount, isDrawAfter = false } = params;
  const evalBefore = evalsByPly.get(move.ply - 1) ?? buildPass2NeutralEval(move.fenBefore);
  const searchedAfter = evalsByPly.get(move.ply);
  if (searchedAfter) {
    return {
      evalBefore,
      evalAfter: searchedAfter,
      evalOrigin: searchOriginsByPly?.get(move.ply) ?? 'searched',
    };
  }

  if (legalMoveCount === 1 && !move.san.endsWith('#') && !isDrawAfter) {
    return {
      evalBefore,
      evalAfter: {
        ...evalBefore,
        fen: move.fenAfter,
        normalizedFen: move.fenAfter,
      },
      evalOrigin: 'carried_forward',
    };
  }

  return {
    evalBefore,
    evalAfter: buildPass2NeutralEval(move.fenAfter),
    evalOrigin: 'neutral_fallback',
  };
}

/**
 * Analyzes Pass 1 evaluations and determines which moves (and BOTH adjacent positions)
 * require deeper Pass 2 verification + MultiPV refinement.
 */
export function selectAdaptivePass2Plies(params: {
  initialFen: string;
  moves: ParsedMove[];
  bookPlies: number;
  legalCounts: number[];
  pass1Evals: Map<number, EvalResult>;
  pass1Origins?: Map<number, 'searched' | 'cached'>;
  requiredBasePositionsCount: number;
  targetDepth: number;
  targetMultipv: number;
  drawAfterMove?: (fenAfter: string) => boolean;
}): AdaptivePass2Plan {
  const {
    initialFen,
    moves,
    bookPlies,
    legalCounts,
    pass1Evals,
    pass1Origins,
    requiredBasePositionsCount,
    targetDepth,
    targetMultipv,
    drawAfterMove,
  } = params;

  const pass1Plies: AnalyzedPly[] = [];
  const reasonsByMovePly: Record<number, EscalationReason[]> = {};
  const flaggedMovePlies: number[] = [];
  const posRequests = new Map<
    number,
    { fen: string; requiredMultiPV: number; reasons: Set<EscalationReason> }
  >();

  const schedulePos = (
    ply: number,
    fen: string,
    requiredMultiPV: number,
    reasons: EscalationReason[]
  ) => {
    const existingEval = pass1Evals.get(ply);
    const existingMultiPV = existingEval?.lines.length ?? 0;
    // Skip duplicate re-search if cache already supplied >= targetDepth with enough PV lines
    if (existingEval && existingEval.depth >= targetDepth && existingMultiPV >= requiredMultiPV) {
      return;
    }

    const entry = posRequests.get(ply) ?? {
      fen,
      requiredMultiPV,
      reasons: new Set<EscalationReason>(),
    };
    entry.requiredMultiPV = Math.max(entry.requiredMultiPV, requiredMultiPV);
    for (const r of reasons) entry.reasons.add(r);
    posRequests.set(ply, entry);
  };

  for (let i = 0; i < moves.length; i++) {
    const move = moves[i]!;
    const legalCount = legalCounts[i] ?? 20;
    const isBook = move.ply <= bookPlies;
    const isForced = legalCount === 1;

    const { evalBefore, evalAfter, evalOrigin } = resolvePlyEvalWithOrigin({
      evalsByPly: pass1Evals,
      searchOriginsByPly: pass1Origins,
      move,
      legalMoveCount: legalCount,
      isDrawAfter: drawAfterMove ? drawAfterMove(move.fenAfter) : false,
    });

    const analyzed = analyzePly({
      move,
      evalBefore,
      evalAfter,
      isBook,
      legalMoveCount: legalCount,
      evalOrigin,
      analysisDepth: evalAfter.depth || evalBefore.depth,
      passUsed: 1,
    });
    pass1Plies.push(analyzed);

    if (isBook || isForced) continue;

    const reasons: EscalationReason[] = [];
    const wpl = analyzed.winProbLoss;
    const cpl = analyzed.centipawnLoss;
    const pv2Score = evalBefore.lines[1]?.score;
    const pvGapWpl = pv2Score
      ? Math.max(
          0,
          analyzed.winProbBefore -
            scoreToSideWinProbabilityLocal(pv2Score, move.side)
        )
      : 0;
    const isBestMove = move.uci === evalBefore.bestMoveUci;

    if (
      wpl >= ADAPTIVE_ANALYSIS_DEFAULTS.WPL_VERIFY_MIN ||
      cpl >= ADAPTIVE_ANALYSIS_DEFAULTS.CPL_VERIFY_MIN
    ) {
      reasons.push('eval_swing');
    }

    if (isNearClassificationThreshold(wpl, cpl)) {
      reasons.push('threshold_boundary');
    }

    if (
      analyzed.classification === 'brilliant' ||
      (wpl <= 3.0 &&
        analyzed.winProbBefore < 94 &&
        analyzed.winProbAfter >= 20 &&
        (move.isCapture || move.isCheck) &&
        wpl >= 0)
    ) {
      if (analyzed.classification === 'brilliant') {
        reasons.push('sacrifice_candidate');
      }
    }

    if (
      analyzed.classification === 'great' ||
      (isBestMove && pvGapWpl >= ADAPTIVE_ANALYSIS_DEFAULTS.GREAT_GAP_VERIFY_MIN) ||
      (pvGapWpl >= ANALYSIS_THRESHOLDS.GREAT_MIN_PV_GAP_WPL && wpl <= 1.5)
    ) {
      reasons.push('great_candidate');
    }

    const hasMate =
      analyzed.evalBefore.type === 'mate' ||
      analyzed.evalAfter.type === 'mate' ||
      evalBefore.lines.some((l) => l.score.type === 'mate') ||
      evalAfter.lines.some((l) => l.score.type === 'mate');
    const extremeSwing =
      (Math.abs(evalBefore.lines[0]?.score.value ?? 0) >= ADAPTIVE_ANALYSIS_DEFAULTS.HIGH_EVAL_CP ||
        Math.abs(evalAfter.lines[0]?.score.value ?? 0) >= ADAPTIVE_ANALYSIS_DEFAULTS.HIGH_EVAL_CP) &&
      cpl >= 25;
    if (hasMate || extremeSwing) {
      reasons.push('mate_or_extreme_eval');
    }

    if (
      evalBefore.stability?.unstable ||
      evalAfter.stability?.unstable ||
      (!isBestMove && wpl === 0)
    ) {
      reasons.push('search_instability');
    }

    if (move.isCheck || Boolean(move.promotion)) {
      reasons.push('forcing_move');
    }

    if (reasons.length > 0) {
      reasonsByMovePly[move.ply] = reasons;
      flaggedMovePlies.push(move.ply);

      const needsExtraMultiPV =
        reasons.includes('sacrifice_candidate') ||
        reasons.includes('great_candidate') ||
        reasons.includes('search_instability');
      const requiredMultiPV = needsExtraMultiPV ? Math.max(3, targetMultipv) : targetMultipv;

      // Re-evaluate BOTH adjacent positions to keep evalBefore and evalAfter depths comparable
      const beforeFen = move.ply === 1 ? initialFen : move.fenBefore;
      schedulePos(move.ply - 1, beforeFen, requiredMultiPV, reasons);
      if (!move.san.endsWith('#')) {
        schedulePos(move.ply, move.fenAfter, requiredMultiPV, reasons);
      }
    }
  }

  const pass2Targets: AdaptivePass2Target[] = Array.from(posRequests.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([ply, req]) => ({
      ply,
      fen: req.fen,
      requiredDepth: targetDepth,
      requiredMultiPV: req.requiredMultiPV,
      reasons: Array.from(req.reasons),
    }));

  const savedPositions = Math.max(0, requiredBasePositionsCount - pass2Targets.length);

  return {
    pass1Plies,
    flaggedMovePlies,
    reasonsByMovePly,
    pass2Targets,
    summary: {
      totalMoves: moves.length,
      totalRequiredPositions: requiredBasePositionsCount,
      pass2PositionCount: pass2Targets.length,
      escalatedMoveCount: flaggedMovePlies.length,
      savedPositions,
    },
  };
}

function scoreToSideWinProbabilityLocal(
  score: { type: 'cp' | 'mate'; value: number },
  side: 'w' | 'b'
): number {
  let whiteWin: number;
  if (score.type === 'mate') {
    whiteWin = score.value > 0 ? 100.0 : score.value < 0 ? 0.0 : 50.0;
  } else {
    const cp = Math.min(ANALYSIS_THRESHOLDS.CP_CLAMP, Math.max(-ANALYSIS_THRESHOLDS.CP_CLAMP, score.value));
    whiteWin = 100 / (1 + Math.exp(-ANALYSIS_THRESHOLDS.WIN_PROB_K * cp));
  }
  return side === 'w' ? whiteWin : 100 - whiteWin;
}

export function isNonFinalShallowClassifications(_c: MoveClassification): boolean {
  return true;
}
