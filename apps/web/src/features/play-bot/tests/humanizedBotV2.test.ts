import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import type { PrincipalVariation } from '@chesslens/shared-types';
import {
  allocateBotClockBudget,
  analyzeBotPositionComplexity,
  computeBotThinkDelayMs,
  createSeededRng,
  selectBotCandidateMove,
} from '../index';

function makePv(multipv: number, uci: string, cp: number, mate?: number): PrincipalVariation {
  return {
    multipv,
    depth: 12,
    nodes: 1000,
    nps: 10000,
    score: mate !== undefined ? { type: 'mate', value: mate } : { type: 'cp', value: cp },
    pvUci: [uci],
    pvSan: [uci],
  };
}

describe('Humanized Bot Engine V2', () => {
  it('detects forced, obvious recapture, familiar opening, quiet, tactical, and critical positions', () => {
    // Familiar opening
    const opening = new Chess();
    opening.move('e4');
    const openingRes = analyzeBotPositionComplexity({
      chess: opening,
      lines: [makePv(1, 'e7e5', 20), makePv(2, 'c7c5', 15), makePv(3, 'e7e6', 5)],
    });
    expect(openingRes.situation).toBe('familiar_opening');
    expect(openingRes.gamePhase).toBe('opening');

    // Obvious recapture
    const recap = new Chess();
    recap.move('e4');
    recap.move('d5');
    const capMove = recap.move('exd5');
    const recapRes = analyzeBotPositionComplexity({
      chess: recap,
      lines: [makePv(1, 'd8d5', 10), makePv(2, 'g8f6', -140)],
      lastOpponentMove: capMove,
    });
    expect(recapRes.situation).toBe('obvious_recapture');

    // Critical (mate threat)
    const mid = new Chess('r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4');
    const critRes = analyzeBotPositionComplexity({
      chess: mid,
      lines: [makePv(1, 'f3g5', 0, 3), makePv(2, 'd2d3', 30)],
    });
    expect(critRes.situation).toBe('critical');
    expect(critRes.reasons).toContain('mate-threat');
  });

  it('allocates dynamic clock budgets and bounds engine search time', () => {
    const quietRapid = allocateBotClockBudget({
      remainingMs: 600_000,
      incrementMs: 5_000,
      timeControlId: 'rapid_10_5',
      ply: 20,
      gamePhase: 'middlegame',
      situation: 'quiet',
      complexityScore: 0.3,
    });
    const criticalRapid = allocateBotClockBudget({
      remainingMs: 600_000,
      incrementMs: 5_000,
      timeControlId: 'rapid_10_5',
      ply: 20,
      gamePhase: 'middlegame',
      situation: 'critical',
      complexityScore: 0.85,
    });
    expect(criticalRapid.targetBudgetMs).toBeGreaterThan(quietRapid.targetBudgetMs);
    expect(criticalRapid.engineSearchMs).toBeLessThan(criticalRapid.targetBudgetMs);

    const timeTrouble = allocateBotClockBudget({
      remainingMs: 4_000,
      incrementMs: 0,
      timeControlId: 'blitz_3_0',
      ply: 40,
      gamePhase: 'endgame',
      situation: 'critical',
      complexityScore: 0.9,
    });
    expect(timeTrouble.inTimeTrouble).toBe(true);
    expect(timeTrouble.targetBudgetMs).toBeLessThanOrEqual(320);
    expect(timeTrouble.engineSearchMs).toBeLessThan(timeTrouble.targetBudgetMs);
  });

  it('varies thinking time by complexity, thinkingSpeed, and time control (not Elo alone)', () => {
    const chess = new Chess('r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4');
    const quietComp = analyzeBotPositionComplexity({
      chess,
      lines: [makePv(1, 'd2d3', 20), makePv(2, 'e1g1', 15)],
    });
    const critComp = analyzeBotPositionComplexity({
      chess,
      lines: [makePv(1, 'f3g5', 0, 3), makePv(2, 'd2d3', 30)],
    });

    const quietRapid = computeBotThinkDelayMs({
      elo: 1400,
      ply: 16,
      legalMoveCount: 30,
      inCheck: false,
      isCaptureOrCheck: false,
      timeControlId: 'rapid_10_0',
      botRemainingMs: 500_000,
      complexity: quietComp,
      thinkingSpeed: 'human',
      seed: 42,
    });
    const critRapid = computeBotThinkDelayMs({
      elo: 1400,
      ply: 16,
      legalMoveCount: 30,
      inCheck: false,
      isCaptureOrCheck: true,
      timeControlId: 'rapid_10_0',
      botRemainingMs: 500_000,
      complexity: critComp,
      thinkingSpeed: 'human',
      seed: 42,
    });
    expect(critRapid).toBeGreaterThan(quietRapid);

    const fast = computeBotThinkDelayMs({
      elo: 1400,
      ply: 16,
      legalMoveCount: 30,
      inCheck: false,
      isCaptureOrCheck: false,
      timeControlId: 'rapid_10_0',
      botRemainingMs: 500_000,
      complexity: critComp,
      thinkingSpeed: 'fast',
      seed: 42,
    });
    const instant = computeBotThinkDelayMs({
      elo: 1400,
      ply: 16,
      legalMoveCount: 30,
      inCheck: false,
      isCaptureOrCheck: false,
      timeControlId: 'rapid_10_0',
      botRemainingMs: 500_000,
      complexity: critComp,
      thinkingSpeed: 'instant',
      seed: 42,
    });
    expect(fast).toBeLessThan(critRapid);
    expect(instant).toBe(0);
  });

  it('supports seeded deterministic candidate selection and preserves UCI_LimitStrength at 1320+', () => {
    const chess = new Chess();
    const lines = [makePv(1, 'e2e4', 25), makePv(2, 'd2d4', 22), makePv(3, 'g1f3', 15)];

    const pickA1 = selectBotCandidateMove({
      chess,
      lines,
      bestMoveUci: 'e2e4',
      elo: 800,
      personality: 'aggressive',
      humanizeTopN: 3,
      limitStrength: false,
      rng: createSeededRng(12345),
    });
    const pickA2 = selectBotCandidateMove({
      chess,
      lines,
      bestMoveUci: 'e2e4',
      elo: 800,
      personality: 'aggressive',
      humanizeTopN: 3,
      limitStrength: false,
      rng: createSeededRng(12345),
    });
    expect(pickA1).toBe(pickA2);

    // Native UCI_LimitStrength must respect Stockfish's handicapped bestMoveUci rather than PV1
    const handicapped = selectBotCandidateMove({
      chess,
      lines: [makePv(1, 'e2e4', 45), makePv(2, 'd2d4', 40)],
      bestMoveUci: 'c2c4',
      elo: 1600,
      personality: 'aggressive',
      humanizeTopN: 1,
      limitStrength: true,
      rng: createSeededRng(99),
    });
    expect(handicapped).toBe('c2c4');

    // When 1320+ Stockfish picked PV1 itself and PV2 is within <= 12cp, personality tie-break works cleanly
    const equalLines = [makePv(1, 'c2c4', 25), makePv(2, 'e2e4', 20), makePv(3, 'd2d4', 18)];
    const aggHigh = selectBotCandidateMove({
      chess,
      lines: equalLines,
      bestMoveUci: 'c2c4',
      elo: 1800,
      personality: 'aggressive',
      humanizeTopN: 1,
      limitStrength: true,
      rng: createSeededRng(7),
    });
    const posHigh = selectBotCandidateMove({
      chess,
      lines: equalLines,
      bestMoveUci: 'c2c4',
      elo: 1800,
      personality: 'positional',
      humanizeTopN: 1,
      limitStrength: true,
      rng: createSeededRng(7),
    });
    expect(aggHigh).toBe('e2e4');
    expect(['c2c4', 'd2d4']).toContain(posHigh);

    // Black side-to-move perspective: -200cp is +200cp for Black; +100cp is a 300cp blunder
    const blackTurn = new Chess();
    blackTurn.move('e4');
    const blackPick = selectBotCandidateMove({
      chess: blackTurn,
      lines: [makePv(1, 'e7e5', -200), makePv(2, 'a7a6', 100)],
      bestMoveUci: 'e7e5',
      elo: 800,
      personality: 'balanced',
      humanizeTopN: 2,
      limitStrength: false,
      rng: createSeededRng(1),
    });
    expect(blackPick).toBe('e7e5');

    // Black forced mate (White-normalized mate -2) must not be deviated from
    const blackMatePick = selectBotCandidateMove({
      chess: blackTurn,
      lines: [makePv(1, 'd8h4', 0, -2), makePv(2, 'e7e5', -50)],
      bestMoveUci: 'd8h4',
      elo: 800,
      personality: 'defensive',
      humanizeTopN: 2,
      limitStrength: false,
      rng: createSeededRng(1),
    });
    expect(blackMatePick).toBe('d8h4');
  });
});
