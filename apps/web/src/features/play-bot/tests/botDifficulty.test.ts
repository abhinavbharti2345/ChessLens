import { describe, expect, it } from 'vitest';
import { BOT_ELO_PRESETS, computeBotThinkDelayMs, getBotConfigForElo } from '../constants';

describe('botDifficulty', () => {
  it('uses Skill Level + MultiPV sampling below 1320 and UCI_LimitStrength at 1320+', () => {
    const beginner = getBotConfigForElo(800);
    const intermediate = getBotConfigForElo(1400);
    const max = getBotConfigForElo(3200);

    expect(beginner.limitStrength).toBe(false);
    expect(beginner.skillLevel).toBeLessThan(10);
    expect(beginner.humanizeTopN).toBeGreaterThan(1);

    expect(intermediate.limitStrength).toBe(true);
    expect(intermediate.uciElo).toBe(1400);

    expect(max.limitStrength).toBe(false);
    expect(max.skillLevel).toBe(20);
    expect(BOT_ELO_PRESETS.length).toBeGreaterThanOrEqual(8);
  });

  it('computes human-like thinking delays scaled by Elo, context, and clock', () => {
    const novice = computeBotThinkDelayMs({
      elo: 400,
      ply: 12,
      legalMoveCount: 25,
      inCheck: false,
      isCaptureOrCheck: false,
      timeControlId: 'untimed',
      botRemainingMs: null,
      randomValue: 0.5,
      deepThinkRoll: 0.9,
    });
    const master = computeBotThinkDelayMs({
      elo: 2400,
      ply: 12,
      legalMoveCount: 25,
      inCheck: false,
      isCaptureOrCheck: false,
      timeControlId: 'untimed',
      botRemainingMs: null,
      randomValue: 0.5,
      deepThinkRoll: 0.9,
    });
    expect(master).toBeGreaterThan(novice);

    const forced = computeBotThinkDelayMs({
      elo: 2400,
      ply: 20,
      legalMoveCount: 1,
      inCheck: true,
      isCaptureOrCheck: false,
      timeControlId: 'untimed',
      botRemainingMs: null,
      randomValue: 0.5,
      deepThinkRoll: 0.1,
    });
    expect(forced).toBeLessThan(550);

    const bullet = computeBotThinkDelayMs({
      elo: 1700,
      ply: 12,
      legalMoveCount: 25,
      inCheck: false,
      isCaptureOrCheck: false,
      timeControlId: 'bullet_1_0',
      botRemainingMs: 40_000,
      randomValue: 0.5,
      deepThinkRoll: 0.9,
    });
    const rapid = computeBotThinkDelayMs({
      elo: 1700,
      ply: 12,
      legalMoveCount: 25,
      inCheck: false,
      isCaptureOrCheck: false,
      timeControlId: 'rapid_10_0',
      botRemainingMs: 500_000,
      randomValue: 0.5,
      deepThinkRoll: 0.9,
    });
    expect(bullet).toBeLessThan(rapid);

    const lowClock = computeBotThinkDelayMs({
      elo: 2400,
      ply: 24,
      legalMoveCount: 25,
      inCheck: false,
      isCaptureOrCheck: true,
      timeControlId: 'blitz_3_0',
      botRemainingMs: 5_000,
      randomValue: 0.5,
      deepThinkRoll: 0.05,
    });
    expect(lowClock).toBeLessThanOrEqual(450);
  });
});
