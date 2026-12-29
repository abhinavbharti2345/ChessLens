import type { Chess, Move } from 'chess.js';
import type { PrincipalVariation } from '@chesslens/shared-types';
import { engineScoreToMoverCp, isMoverForcedMate } from './complexity';

export type BotPersonality =
  | 'balanced'
  | 'aggressive'
  | 'defensive'
  | 'tactical'
  | 'positional';

export interface CandidateSelectionInput {
  chess: Chess;
  lines: PrincipalVariation[];
  bestMoveUci: string;
  elo: number;
  personality: BotPersonality;
  humanizeTopN: number;
  limitStrength: boolean;
  maxDropCp?: number;
  candidateWeights?: ReadonlyArray<number>;
  rng: () => number;
}

const OPENING_PREFERRED_UCI: Record<BotPersonality, ReadonlyArray<string>> = {
  balanced: ['e2e4', 'd2d4', 'e7e5', 'c7c5', 'd7d5', 'g1f3', 'g8f6'],
  aggressive: ['e2e4', 'c7c5', 'g8f6', 'f2f4', 'b1c3', 'f1c4', 'g7g6'],
  defensive: ['d2d4', 'c7c6', 'e7e6', 'g1f3', 'g8f6', 'e2e3', 'b7b6'],
  tactical: ['e2e4', 'c7c5', 'b1c3', 'b8c6', 'f1c4', 'd7d5', 'g1f3'],
  positional: ['d2d4', 'c2c4', 'e7e6', 'd7d5', 'g1f3', 'g8f6', 'g2g3'],
};

const CENTRAL_SQUARES = new Set(['d4', 'e4', 'd5', 'e5', 'c4', 'c5', 'f4', 'f5']);

function scoreMoveForPersonality(
  move: Move,
  personality: BotPersonality,
  ply: number
): number {
  let bonus = 0;

  if (ply < 6 && OPENING_PREFERRED_UCI[personality].includes(`${move.from}${move.to}`)) {
    bonus += 14;
  }

  const isCheck = move.san.includes('+') || move.san.includes('#');
  const isCapture = Boolean(move.captured);
  const isCastle = move.san === 'O-O' || move.san === 'O-O-O';
  const toRank = Number(move.to[1]);
  const fromRank = Number(move.from[1]);
  const isForward = move.color === 'w' ? toRank > fromRank : toRank < fromRank;

  switch (personality) {
    case 'aggressive':
      if (isCheck) bonus += 16;
      if (isCapture) bonus += 10;
      if (isForward) bonus += 6;
      if (move.piece === 'p' && isForward) bonus += 4;
      break;
    case 'tactical':
      if (isCheck) bonus += 18;
      if (isCapture) bonus += 14;
      if (move.promotion) bonus += 14;
      break;
    case 'defensive':
      if (isCastle) bonus += 18;
      if (!isForward && move.piece !== 'p') bonus += 6;
      if (isCapture && !isCheck) bonus += 4;
      break;
    case 'positional':
      if (isCastle) bonus += 12;
      if (CENTRAL_SQUARES.has(move.to)) bonus += 10;
      if ((move.piece === 'n' || move.piece === 'b') && ply < 16) bonus += 8;
      break;
    case 'balanced':
    default:
      break;
  }

  return bonus;
}

/**
 * Selects a move from Stockfish MultiPV lines without double-penalizing Elo.
 * - When `limitStrength` is true (1320-3189 Elo), Stockfish's own `bestmove` already
 *   applies `UCI_LimitStrength` / `UCI_Elo` calibration, so we ALWAYS return `bestMoveUci`.
 * - At 3190+ Elo (`limitStrength === false && humanizeTopN <= 1`), returns `bestMoveUci`
 *   with optional <= 12cp personality tie-break.
 * - Below 1320 Elo, uses calibrated MultiPV sampling from the side-to-move's perspective.
 */
export function selectBotCandidateMove(input: CandidateSelectionInput): string {
  const {
    chess,
    lines,
    bestMoveUci,
    elo,
    personality,
    humanizeTopN,
    limitStrength,
    maxDropCp: configMaxDropCp,
    candidateWeights,
    rng,
  } = input;
  const fallback = bestMoveUci || lines[0]?.pvUci[0] || '';
  if (lines.length === 0) return fallback;

  const pv1Uci = lines[0]?.pvUci[0];
  // Native UCI_LimitStrength: if Stockfish picked an Elo-handicapped move (bestMoveUci !== pv1Uci),
  // ALWAYS respect it. Only apply subtle <= 12cp personality tie-breaking when Stockfish chose pv1Uci.
  if (limitStrength && pv1Uci && bestMoveUci && bestMoveUci !== pv1Uci) {
    return fallback;
  }

  const turn = chess.turn();
  const topScore = lines[0]!.score;
  // Never deviate from a forced mate for the moving side
  if (isMoverForcedMate(topScore, turn, 6)) {
    return fallback;
  }

  const ply = chess.history().length;
  const verboseMoves = chess.moves({ verbose: true });
  const topCp = engineScoreToMoverCp(topScore, turn);

  if (limitStrength || humanizeTopN <= 1) {
    if (personality === 'balanced' && ply >= 6) {
      return fallback;
    }
    const nearEqual = lines.filter((l) => {
      if (l.score.type === 'mate') return false;
      return topCp - engineScoreToMoverCp(l.score, turn) <= 12;
    });
    if (nearEqual.length <= 1) return fallback;

    let bestUci = fallback;
    let bestComposite = -Infinity;
    for (const line of nearEqual) {
      const uci = line.pvUci[0];
      if (!uci) continue;
      const move = verboseMoves.find(
        (m) => m.from === uci.slice(0, 2) && m.to === uci.slice(2, 4)
      );
      const pBonus = move ? scoreMoveForPersonality(move, personality, ply) : 0;
      const composite = engineScoreToMoverCp(line.score, turn) + pBonus + (rng() - 0.5) * 4;
      if (composite > bestComposite) {
        bestComposite = composite;
        bestUci = uci;
      }
    }
    return bestUci;
  }

  // Sub-1320 path: calibrated MultiPV sampling with side-to-move perspective
  const maxDropCp = configMaxDropCp ?? (elo >= 1000 ? 220 : elo >= 700 ? 320 : 650);
  const pool = lines.slice(0, Math.max(1, humanizeTopN)).filter((l, idx) => {
    if (idx === 0) return true;
    const moverLineCp = engineScoreToMoverCp(l.score, turn);
    // Reject lines where opponent has a forced mate
    if (l.score.type === 'mate' && moverLineCp < 0) return false;
    return topCp - moverLineCp <= maxDropCp;
  });

  if (pool.length <= 1) return fallback;

  const defaultWeights = [0.62, 0.26, 0.12];
  const weights = candidateWeights ?? defaultWeights;
  const scored = pool.map((line, idx) => {
    const uci = line.pvUci[0] ?? fallback;
    const move = verboseMoves.find(
      (m) => m.from === uci.slice(0, 2) && m.to === uci.slice(2, 4)
    );
    const pBonus = move ? scoreMoveForPersonality(move, personality, ply) : 0;
    const baseWeight = weights[idx] ?? 0.05;
    return {
      uci,
      weight: Math.max(0.02, baseWeight + pBonus * 0.004),
    };
  });

  const totalWeight = scored.reduce((sum, s) => sum + s.weight, 0);
  let roll = rng() * totalWeight;
  for (const item of scored) {
    roll -= item.weight;
    if (roll <= 0) return item.uci;
  }
  return scored[0]!.uci;
}
