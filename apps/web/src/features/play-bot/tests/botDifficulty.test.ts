import { describe, expect, it } from 'vitest';
import { BOT_ELO_PRESETS, getBotConfigForElo } from '../constants';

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
});
