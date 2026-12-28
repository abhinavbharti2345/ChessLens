import type { Chess, Move } from 'chess.js';
import type { PrincipalVariation } from '@chesslens/shared-types';
import { engineScoreToCp } from './complexity';

export type BotPersonality =
  | 'balanced'
  | 'aggressive'
  | 'defensive'
  | 'tactical'
  | 'positional';

export interface CandidateSelectionInput {
  chess: Chess;
  lines: PrincipalVariation[];
  elo: number;
  personality: BotPersonality;
  humanizeTopN: number;
  limitStrength: boolean;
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
 * - When `limitStrength` is true (1320+ Elo), Stockfish already limits strength via `UCI_Elo`:
 *   only ties within <= 18cp are broken by personality/opening preference.
 * - Below 1320 Elo, uses calibrated MultiPV sampling across `humanizeTopN` lines.
 */
export function selectBotCandidateMove(input: CandidateSelectionInput): string {
  const { chess, lines, elo, personality, humanizeTopN, limitStrength, rng } = input;
  const fallback = lines[0]?.pvUci[0] ?? '';
  if (lines.length === 0) return fallback;

  const topScore = lines[0]!.score;
  // Never deviate from a forced mate in 1..6
  if (topScore.type === 'mate' && topScore.value > 0 && topScore.value <= 6) {
    return lines[0]!.pvUci[0] ?? fallback;
  }

  const ply = chess.history().length;
  const verboseMoves = chess.moves({ verbose: true });
  const topCp = engineScoreToCp(topScore);

  if (limitStrength || humanizeTopN <= 1) {
    // High-Elo path: preserve UCI_Elo strength, apply subtle personality tie-break within 18cp
    if (personality === 'balanced' && ply >= 6) {
      return fallback;
    }
    const nearEqual = lines.filter((l) => {
      if (l.score.type === 'mate') return false;
      return topCp - engineScoreToCp(l.score) <= 18;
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
      const composite = engineScoreToCp(line.score) + pBonus + (rng() - 0.5) * 4;
      if (composite > bestComposite) {
        bestComposite = composite;
        bestUci = uci;
      }
    }
    return bestUci;
  }

  // Sub-1320 path: calibrated MultiPV sampling with personality weighting
  const maxDropCp = elo >= 1000 ? 75 : elo >= 700 ? 140 : 220;
  const pool = lines.slice(0, Math.max(1, humanizeTopN)).filter((l, idx) => {
    if (idx === 0) return true;
    if (l.score.type === 'mate' && l.score.value < 0) return false;
    return topCp - engineScoreToCp(l.score) <= maxDropCp;
  });

  if (pool.length <= 1) return fallback;

  const scored = pool.map((line, idx) => {
    const uci = line.pvUci[0] ?? fallback;
    const move = verboseMoves.find(
      (m) => m.from === uci.slice(0, 2) && m.to === uci.slice(2, 4)
    );
    const pBonus = move ? scoreMoveForPersonality(move, personality, ply) : 0;
    const baseWeight = idx === 0 ? 0.62 : idx === 1 ? 0.26 : 0.12;
    return {
      uci,
      weight: Math.max(0.05, baseWeight + pBonus * 0.008),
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
