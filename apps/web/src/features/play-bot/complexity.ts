import { Chess, type Move } from 'chess.js';
import type { EngineScore, PrincipalVariation } from '@chesslens/shared-types';

export type BotGamePhase = 'opening' | 'middlegame' | 'endgame';

export type BotPositionSituation =
  | 'forced'
  | 'obvious_recapture'
  | 'familiar_opening'
  | 'quiet'
  | 'tactical'
  | 'critical';

export interface PositionComplexity {
  /** Normalized 0..1 complexity score. */
  score: number;
  situation: BotPositionSituation;
  gamePhase: BotGamePhase;
  /** Centipawn gap between PV1 and PV2 (null if only 1 legal move / 1 PV). */
  topGapCp: number | null;
  /** Centipawn gap between PV1 and PV3 (null if < 3 PVs). */
  thirdGapCp: number | null;
  legalMoveCount: number;
  inCheck: boolean;
  tacticalDensity: number;
  kingDanger: number;
  reasons: string[];
}

export function engineScoreToCp(score: EngineScore | undefined): number {
  if (!score) return 0;
  if (score.type === 'mate') {
    const sign = score.value >= 0 ? 1 : -1;
    return sign * (10_000 - Math.min(99, Math.abs(score.value)) * 50);
  }
  return score.value;
}

/**
 * Converts a White-normalized EngineScore into the side-to-move's perspective
 * (+ is good for the moving side, - is bad for the moving side).
 */
export function engineScoreToMoverCp(
  score: EngineScore | undefined,
  sideToMove: 'w' | 'b'
): number {
  const whiteCp = engineScoreToCp(score);
  return sideToMove === 'b' ? -whiteCp : whiteCp;
}

export function isMoverForcedMate(
  score: EngineScore | undefined,
  sideToMove: 'w' | 'b',
  maxMoves = 6
): boolean {
  if (!score || score.type !== 'mate') return false;
  const moverMateVal = sideToMove === 'b' ? -score.value : score.value;
  return moverMateVal > 0 && moverMateVal <= maxMoves;
}

const PIECE_VALUES: Record<string, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

export function detectGamePhase(chess: Chess, ply: number): BotGamePhase {
  const board = chess.board();
  let nonPawnMaterial = 0;
  let queenCount = 0;

  for (const row of board) {
    for (const sq of row) {
      if (!sq) continue;
      if (sq.type === 'q') queenCount += 1;
      if (sq.type !== 'p' && sq.type !== 'k') {
        nonPawnMaterial += PIECE_VALUES[sq.type] ?? 0;
      }
    }
  }

  if (nonPawnMaterial <= 24 || (queenCount === 0 && nonPawnMaterial <= 30)) {
    return 'endgame';
  }
  if (ply < 14 && nonPawnMaterial >= 52) {
    return 'opening';
  }
  return 'middlegame';
}

function estimateKingDanger(chess: Chess): number {
  const turn = chess.turn();
  const board = chess.board();
  let kingFile = -1;
  let kingRank = -1;

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const piece = board[r]?.[f];
      if (piece && piece.type === 'k' && piece.color === turn) {
        kingRank = r;
        kingFile = f;
        break;
      }
    }
  }

  if (kingFile === -1) return 0;

  let danger = chess.inCheck() ? 0.55 : 0;

  // Uncastled king in center files (d/e) after move 8 adds king danger
  if ((kingFile === 3 || kingFile === 4) && chess.history().length >= 16) {
    danger += 0.2;
  }

  // Check missing pawn shield in front of king
  const forwardRank = turn === 'w' ? kingRank - 1 : kingRank + 1;
  if (forwardRank >= 0 && forwardRank < 8) {
    let shieldPawns = 0;
    for (let df = -1; df <= 1; df++) {
      const nf = kingFile + df;
      if (nf < 0 || nf >= 8) continue;
      const p = board[forwardRank]?.[nf];
      if (p && p.type === 'p' && p.color === turn) {
        shieldPawns += 1;
      }
    }
    if (shieldPawns === 0) danger += 0.25;
    else if (shieldPawns === 1) danger += 0.1;
  }

  return Math.min(1, danger);
}

export interface ComplexityInput {
  chess: Chess;
  lines: PrincipalVariation[];
  verboseMoves?: Move[];
  lastOpponentMove?: { to: string; captured?: string } | null;
}

/**
 * Classifies position complexity and tactical situation using Stockfish MultiPV lines
 * and board heuristics.
 */
export function analyzeBotPositionComplexity(input: ComplexityInput): PositionComplexity {
  const { chess, lines } = input;
  const verboseMoves = input.verboseMoves ?? chess.moves({ verbose: true });
  const ply = chess.history().length;
  const gamePhase = detectGamePhase(chess, ply);
  const inCheck = chess.inCheck();
  const legalMoveCount = verboseMoves.length;
  const reasons: string[] = [];

  const pv1Cp = engineScoreToCp(lines[0]?.score);
  const pv2Cp = lines.length > 1 ? engineScoreToCp(lines[1]?.score) : null;
  const pv3Cp = lines.length > 2 ? engineScoreToCp(lines[2]?.score) : null;
  const topGapCp = pv2Cp !== null ? Math.abs(pv1Cp - pv2Cp) : null;
  const thirdGapCp = pv3Cp !== null ? Math.abs(pv1Cp - pv3Cp) : null;

  const captureOrCheckMoves = verboseMoves.filter(
    (m) => Boolean(m.captured) || m.san.includes('+') || m.san.includes('#') || Boolean(m.promotion)
  );
  const tacticalDensity =
    legalMoveCount > 0 ? Math.min(1, captureOrCheckMoves.length / Math.max(6, legalMoveCount * 0.45)) : 0;
  const kingDanger = estimateKingDanger(chess);

  if (legalMoveCount <= 1) {
    reasons.push('single-legal-move');
    return {
      score: 0.05,
      situation: 'forced',
      gamePhase,
      topGapCp,
      thirdGapCp,
      legalMoveCount,
      inCheck,
      tacticalDensity,
      kingDanger,
      reasons,
    };
  }

  // Detect obvious recapture: opponent just captured on square S and PV1 recaptures on S with clear margin
  const bestUci = lines[0]?.pvUci[0];
  const lastOpp = input.lastOpponentMove;
  if (
    lastOpp?.captured &&
    bestUci &&
    bestUci.slice(2, 4) === lastOpp.to &&
    (topGapCp === null || topGapCp >= 110)
  ) {
    reasons.push('obvious-recapture');
    return {
      score: 0.15,
      situation: 'obvious_recapture',
      gamePhase,
      topGapCp,
      thirdGapCp,
      legalMoveCount,
      inCheck,
      tacticalDensity,
      kingDanger,
      reasons,
    };
  }

  // Familiar opening: early plies, not in check, balanced eval, multiple reasonable continuations
  if (ply <= 8 && !inCheck && Math.abs(pv1Cp) < 120 && (topGapCp === null || topGapCp < 90)) {
    reasons.push('familiar-opening');
    return {
      score: 0.2,
      situation: 'familiar_opening',
      gamePhase: 'opening',
      topGapCp,
      thirdGapCp,
      legalMoveCount,
      inCheck,
      tacticalDensity,
      kingDanger,
      reasons,
    };
  }

  let score = 0.25;

  // Narrow margin between top moves or sharp "only move" tactical cliff
  const isMateThreat = lines.some((l) => l.score.type === 'mate');
  if (isMateThreat) {
    score += 0.35;
    reasons.push('mate-threat');
  } else if (topGapCp !== null && topGapCp <= 25 && Math.abs(pv1Cp) < 400) {
    score += 0.22;
    reasons.push('narrow-candidate-margin');
  } else if (topGapCp !== null && topGapCp >= 180 && Math.abs(pv1Cp) < 350) {
    // Only-move tactical cliff (one move holds, others collapse)
    score += 0.28;
    reasons.push('only-move-tactic');
  }

  if (inCheck) {
    score += 0.2;
    reasons.push('in-check');
  }
  if (kingDanger >= 0.45) {
    score += 0.18;
    reasons.push('king-safety-pressure');
  }
  if (tacticalDensity >= 0.45) {
    score += 0.18;
    reasons.push('high-tactical-density');
  }
  if (legalMoveCount >= 35) {
    score += 0.1;
    reasons.push('wide-branching');
  }
  if (gamePhase === 'endgame' && topGapCp !== null && topGapCp <= 35) {
    score += 0.12;
    reasons.push('precise-endgame');
  }

  score = Math.max(0, Math.min(1, score));

  let situation: BotPositionSituation = 'quiet';
  if (score >= 0.68 || isMateThreat || (topGapCp !== null && topGapCp >= 180 && Math.abs(pv1Cp) < 350)) {
    situation = 'critical';
  } else if (score >= 0.46 || tacticalDensity >= 0.45 || inCheck) {
    situation = 'tactical';
  } else {
    reasons.push('quiet-position');
  }

  return {
    score,
    situation,
    gamePhase,
    topGapCp,
    thirdGapCp,
    legalMoveCount,
    inCheck,
    tacticalDensity,
    kingDanger,
    reasons,
  };
}
