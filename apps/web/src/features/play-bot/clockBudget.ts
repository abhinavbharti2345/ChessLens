import { getTimeControlById, type BotTimeControlId } from './constants';
import type { BotGamePhase, BotPositionSituation } from './complexity';

export interface ClockBudgetInput {
  remainingMs: number | null;
  incrementMs: number;
  timeControlId: BotTimeControlId;
  ply: number;
  gamePhase: BotGamePhase;
  situation: BotPositionSituation;
  complexityScore: number;
}

export interface BotClockBudget {
  /** Target total thinking budget (search + humanization delay) in ms. */
  targetBudgetMs: number;
  /** Maximum Stockfish `go movetime` budget in ms (leaves execution/render buffer). */
  engineSearchMs: number;
  /** Reserved buffer for worker IPC, board sync, and rendering. */
  executionReserveMs: number;
  estimatedMovesLeft: number;
  inTimeTrouble: boolean;
}

const SITUATION_BUDGET_MULTIPLIER: Record<BotPositionSituation, number> = {
  forced: 0.25,
  obvious_recapture: 0.35,
  familiar_opening: 0.55,
  quiet: 0.85,
  tactical: 1.25,
  critical: 1.65,
};

export function estimateRemainingMoves(ply: number, gamePhase: BotGamePhase): number {
  if (gamePhase === 'opening') return Math.max(24, 38 - Math.floor(ply / 2));
  if (gamePhase === 'middlegame') return Math.max(14, 30 - Math.floor(ply / 3));
  return Math.max(8, 22 - Math.floor(ply / 4));
}

/**
 * Allocates a dynamic per-move clock budget and bounds Stockfish search time
 * while reserving safety buffer for execution and UI rendering.
 */
export function allocateBotClockBudget(input: ClockBudgetInput): BotClockBudget {
  const tc = getTimeControlById(input.timeControlId);
  const estimatedMovesLeft = estimateRemainingMoves(input.ply, input.gamePhase);
  const executionReserveMs = tc.category === 'bullet' ? 140 : 220;

  if (input.remainingMs === null || tc.initialMs === 0) {
    // Untimed game: generous search cap scaled by situation & complexity
    const baseMs = 1400 + input.complexityScore * 2200;
    const targetBudgetMs = Math.round(baseMs * SITUATION_BUDGET_MULTIPLIER[input.situation]);
    const engineSearchMs = Math.max(120, Math.min(2800, Math.round(targetBudgetMs * 0.65)));
    return {
      targetBudgetMs,
      engineSearchMs,
      executionReserveMs,
      estimatedMovesLeft,
      inTimeTrouble: false,
    };
  }

  const remaining = Math.max(0, input.remainingMs);
  const inTimeTrouble = remaining < (tc.category === 'bullet' ? 8_000 : 20_000);
  const emergencyFloorMs = tc.category === 'bullet' ? 1_200 : 2_500;
  const usableMs = Math.max(0, remaining - emergencyFloorMs);

  const basePerMove = usableMs / estimatedMovesLeft + input.incrementMs * 0.75;
  const mult = SITUATION_BUDGET_MULTIPLIER[input.situation];
  let targetBudgetMs = basePerMove * mult;

  // Never spend more than a safe fraction of remaining clock on a single move
  const maxSingleMoveFraction = inTimeTrouble ? 0.08 : 0.2;
  targetBudgetMs = Math.min(targetBudgetMs, remaining * maxSingleMoveFraction);

  if (remaining < 5_000) {
    targetBudgetMs = Math.min(targetBudgetMs, 260);
  } else if (remaining < 12_000) {
    targetBudgetMs = Math.min(targetBudgetMs, 650);
  }

  targetBudgetMs = Math.max(120, Math.round(targetBudgetMs));
  const engineSearchMs = Math.max(
    60,
    Math.min(
      tc.category === 'bullet' ? 900 : tc.category === 'blitz' ? 1800 : 3200,
      targetBudgetMs - executionReserveMs > 60
        ? Math.round((targetBudgetMs - executionReserveMs) * 0.7)
        : Math.round(targetBudgetMs * 0.55)
    )
  );

  return {
    targetBudgetMs,
    engineSearchMs,
    executionReserveMs,
    estimatedMovesLeft,
    inTimeTrouble,
  };
}
