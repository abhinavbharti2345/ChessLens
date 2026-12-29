import { Chess, type PieceSymbol } from 'chess.js';
import type {
  AnalyzedPly,
  CoachMoveContext,
  EngineScore,
  PrincipalVariation,
  Side,
} from '@chesslens/shared-types';

const PIECE_NAMES: Record<PieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

/**
 * Format a White-perspective EngineScore into explicit plain-word text
 * so an 8B model never confuses +/- signs, sides, or forced mates.
 */
export function formatCoachEvalText(score: EngineScore): string {
  if (score.type === 'mate') {
    if (score.isCheckmate) {
      if (score.value > 0) return 'White has delivered checkmate (1-0)';
      if (score.value < 0) return 'Black has delivered checkmate (0-1)';
      return 'Checkmate';
    }
    const abs = Math.abs(score.value);
    if (score.value > 0) return `White has a forced mate in ${abs}`;
    if (score.value < 0) return `Black has a forced mate in ${abs}`;
    return 'Checkmate';
  }
  const abs = Math.abs(score.value);
  const pawns = (score.value / 100).toFixed(2);
  const signed = `${score.value >= 0 ? '+' : ''}${pawns}`;

  if (abs < 20) return `Position is equal (${signed})`;
  if (score.value > 0) {
    if (abs < 80) return `White is slightly better (${signed})`;
    if (abs < 200) return `White is clearly better (${signed})`;
    return `White is winning (${signed})`;
  }
  if (abs < 80) return `Black is slightly better (${signed})`;
  if (abs < 200) return `Black is clearly better (${signed})`;
  return `Black is winning (${signed})`;
}

export function formatContinuationType(
  score: EngineScore
): 'forced mate' | 'one possible continuation, not forced' {
  return score.type === 'mate' ? 'forced mate' : 'one possible continuation, not forced';
}

export function describePlayedMove(
  san: string,
  moveNumber: number,
  side: Side,
  fenBefore?: string,
  uci?: string
): {
  isCapture: boolean;
  isCheck: boolean;
  movedPiece?: string;
  capturedPiece?: string;
  summary: string;
} {
  let isCapture = san.includes('x');
  const isCheck = san.includes('+') || san.includes('#');
  const prefix = `${moveNumber}${side === 'w' ? '.' : '...'}`;

  let movedPiece: string | undefined;
  let capturedPiece: string | undefined;

  if (fenBefore) {
    try {
      const board = new Chess(fenBefore);
      const from = uci && uci.length >= 4 ? uci.slice(0, 2) : undefined;
      const to = uci && uci.length >= 4 ? uci.slice(2, 4) : undefined;
      const promotion = uci && uci.length >= 5 ? uci[4] : undefined;
      const move = from && to ? board.move({ from, to, promotion }) : board.move(san);
      if (move) {
        const moverLabel = move.color === 'w' ? 'White' : 'Black';
        const oppLabel = move.color === 'w' ? 'Black' : 'White';
        movedPiece = `${moverLabel} ${PIECE_NAMES[move.piece]}`;
        if (move.captured) {
          isCapture = true;
          const capSquare = move.flags.includes('e') ? `${move.to[0]}${move.from[1]}` : move.to;
          capturedPiece = `${oppLabel} ${PIECE_NAMES[move.captured]} on ${capSquare}`;
        }
      }
    } catch {
      // Fallback safely to SAN-only flags if fenBefore is unavailable or malformed
    }
  }

  const captureText = capturedPiece
    ? `captures ${capturedPiece}`
    : isCapture
      ? 'capture'
      : 'not a capture';
  const checkText = isCheck ? 'check' : 'not a check';
  return {
    isCapture,
    isCheck,
    ...(movedPiece ? { movedPiece } : {}),
    ...(capturedPiece ? { capturedPiece } : {}),
    summary: `${prefix} ${san} (${captureText}, ${checkText})`,
  };
}

/**
 * Format a SAN move sequence with explicit move numbers and White/Black dots.
 * Example: startMove=12, startSide='b', ['Bg4', 'f3'] -> "12... Bg4 13. f3"
 */
export function formatNumberedSanLine(
  moves: string[],
  startMoveNumber: number,
  startSide: Side
): string {
  if (moves.length === 0) return '';
  const parts: string[] = [];
  let moveNum = startMoveNumber;
  let side = startSide;

  for (let i = 0; i < moves.length; i++) {
    const san = moves[i];
    if (!san) continue;
    if (side === 'w') {
      parts.push(`${moveNum}. ${san}`);
      side = 'b';
    } else {
      if (i === 0) {
        parts.push(`${moveNum}... ${san}`);
      } else {
        parts.push(san);
      }
      side = 'w';
      moveNum += 1;
    }
  }
  return parts.join(' ');
}

/**
 * Assemble a complete, side- and move-labeled CoachMoveContext from an analyzed ply.
 */
export function buildCoachMoveContext(params: {
  ply: AnalyzedPly;
  recentHistorySan: string[];
  principalVariations: PrincipalVariation[];
  alternativeLinesBefore?: PrincipalVariation[];
  bestLine?: string[];
  opening?: { eco: string; name: string } | null;
}): CoachMoveContext {
  const { ply, recentHistorySan, principalVariations, alternativeLinesBefore, bestLine, opening } =
    params;
  const movingSide = ply.side === 'w' ? 'White' : 'Black';
  const opponentSide = ply.side === 'w' ? 'Black' : 'White';
  const afterSide = ply.side === 'w' ? 'b' : 'w';
  const afterMoveNumber = ply.side === 'w' ? ply.moveNumber : ply.moveNumber + 1;

  const resolvedBestLine =
    bestLine && bestLine.length > 0
      ? bestLine.slice(0, 6)
      : ply.bestLineSan && ply.bestLineSan.length > 0
        ? ply.bestLineSan.slice(0, 6)
        : ply.bestMoveSan
          ? [ply.bestMoveSan]
          : [];

  const played = describePlayedMove(ply.san, ply.moveNumber, ply.side, ply.fenBefore, ply.uci);

  return {
    fenBefore: ply.fenBefore,
    fenAfter: ply.fenAfter,
    ply: ply.ply,
    moveNumber: ply.moveNumber,
    sideToMove: ply.side,
    movingSide,
    opponentSide,
    playerMoveSan: ply.san,
    playerMoveUci: ply.uci,
    playedMoveSummary: played.summary,
    ...(played.movedPiece ? { movedPiece: played.movedPiece } : {}),
    ...(played.capturedPiece ? { capturedPiece: played.capturedPiece } : {}),
    isCapture: played.isCapture,
    isCheck: played.isCheck,
    bestMoveSan: ply.bestMoveSan,
    bestMoveUci: ply.bestMoveUci,
    bestLine: resolvedBestLine,
    bestLineNumbered: formatNumberedSanLine(resolvedBestLine, ply.moveNumber, ply.side),
    ...(alternativeLinesBefore && alternativeLinesBefore.length > 0
      ? {
          alternativeLinesBefore: alternativeLinesBefore.slice(0, 3).map((pv) => {
            const pvMoves = pv.pvSan.slice(0, 6);
            return {
              multipv: pv.multipv,
              score: pv.score,
              scoreText: formatCoachEvalText(pv.score),
              continuationType: formatContinuationType(pv.score),
              pvSan: pvMoves,
              pvNumbered: formatNumberedSanLine(pvMoves, ply.moveNumber, ply.side),
            };
          }),
        }
      : {}),
    classification: ply.classification,
    evalBefore: ply.evalBefore,
    evalAfter: ply.evalAfter,
    evalBeforeText: formatCoachEvalText(ply.evalBefore),
    evalAfterText: formatCoachEvalText(ply.evalAfter),
    winProbBefore: ply.winProbBefore,
    winProbAfter: ply.winProbAfter,
    winChanceSummary: `${movingSide}'s win chance: ${ply.winProbBefore.toFixed(1)}% -> ${ply.winProbAfter.toFixed(1)}%`,
    centipawnLoss: Math.round(ply.centipawnLoss),
    winProbLoss: Number(ply.winProbLoss.toFixed(1)),
    principalVariations: principalVariations.slice(0, 3).map((pv) => {
      const pvMoves = pv.pvSan.slice(0, 6);
      return {
        multipv: pv.multipv,
        score: pv.score,
        scoreText: formatCoachEvalText(pv.score),
        continuationType: formatContinuationType(pv.score),
        pvSan: pvMoves,
        pvNumbered: formatNumberedSanLine(pvMoves, afterMoveNumber, afterSide),
      };
    }),
    tacticalPatterns: ply.tacticalPatterns,
    openingName: opening?.name,
    ecoCode: opening?.eco,
    recentMoveHistorySan: recentHistorySan,
  };
}

/**
 * Strip raw numeric evals/scores before sending moveContext to the LLM
 * so Qwen3 relies strictly on pre-computed word labels.
 */
export function serializeMoveContextForLlm(
  ctx?: CoachMoveContext
): Record<string, unknown> | undefined {
  if (!ctx) return undefined;
  return {
    moveNumber: ctx.moveNumber,
    movingSide: ctx.movingSide,
    opponentSide: ctx.opponentSide,
    playedMoveSummary: ctx.playedMoveSummary,
    playerMoveSan: ctx.playerMoveSan,
    ...(ctx.movedPiece ? { movedPiece: ctx.movedPiece } : {}),
    ...(ctx.capturedPiece ? { capturedPiece: ctx.capturedPiece } : {}),
    isCapture: ctx.isCapture,
    isCheck: ctx.isCheck,
    classification: ctx.classification,
    bestMoveSan: ctx.bestMoveSan,
    bestLineNumbered: ctx.bestLineNumbered,
    ...(ctx.alternativeLinesBefore
      ? {
          alternativeLinesBefore: ctx.alternativeLinesBefore.map((pv) => ({
            multipv: pv.multipv,
            scoreText: pv.scoreText,
            continuationType: pv.continuationType,
            pvNumbered: pv.pvNumbered,
          })),
        }
      : {}),
    evalBeforeText: ctx.evalBeforeText,
    evalAfterText: ctx.evalAfterText,
    winChanceSummary: ctx.winChanceSummary,
    principalVariations: ctx.principalVariations.map((pv) => ({
      multipv: pv.multipv,
      scoreText: pv.scoreText,
      continuationType: pv.continuationType,
      pvNumbered: pv.pvNumbered,
    })),
    tacticalPatterns: ctx.tacticalPatterns,
    openingName: ctx.openingName,
    ecoCode: ctx.ecoCode,
    recentMoveHistorySan: ctx.recentMoveHistorySan,
  };
}

export interface CoachChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export const COACH_MAX_TOTAL_INPUT_CHARS = 11_000;
export const COACH_MAX_HISTORY_CHARS = 6_000;

/**
 * Keeps the most recent chat turns that fit inside the num_ctx=4096 character budget
 * while always reserving space for `systemPrompt` and `userPrompt` (which carry Stockfish engine facts).
 */
export function trimCoachConversationHistory(
  turns: ReadonlyArray<CoachChatTurn> | undefined,
  options: {
    systemPrompt: string;
    userPrompt: string;
    maxHistoryChars?: number;
    maxTotalChars?: number;
  }
): CoachChatTurn[] {
  if (!turns || turns.length === 0) return [];
  const maxTotal = options.maxTotalChars ?? COACH_MAX_TOTAL_INPUT_CHARS;
  const maxHistory = options.maxHistoryChars ?? COACH_MAX_HISTORY_CHARS;
  const reserved = options.systemPrompt.length + options.userPrompt.length;
  const availableBudget = Math.min(maxHistory, Math.max(0, maxTotal - reserved));
  if (availableBudget <= 0) return [];

  const kept: CoachChatTurn[] = [];
  let used = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i]!;
    if (used + turn.content.length > availableBudget) break;
    kept.push(turn);
    used += turn.content.length;
  }
  kept.reverse();
  return kept;
}
