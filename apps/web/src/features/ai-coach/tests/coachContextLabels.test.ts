import { describe, expect, it } from 'vitest';
import type { AnalyzedPly, PrincipalVariation } from '@chesslens/shared-types';
import { formatCoachEvalText, formatNumberedSanLine } from '../services/coachContextLabels';
import { buildCoachMoveContext } from '../store/useCoachStore';

describe('coachContextLabels', () => {
  it('formats ordinary cp evals and mate scores for both sides', () => {
    expect(formatCoachEvalText({ type: 'cp', value: 45 })).toBe('+0.45 (White advantage)');
    expect(formatCoachEvalText({ type: 'cp', value: -135 })).toBe('-1.35 (Black advantage)');
    expect(formatCoachEvalText({ type: 'cp', value: 10 })).toBe('+0.10 (Equal)');
    expect(formatCoachEvalText({ type: 'mate', value: 2 })).toBe('Mate in 2 for White');
    expect(formatCoachEvalText({ type: 'mate', value: -3 })).toBe('Mate in 3 for Black');
  });

  it('numbers SAN lines accurately starting from White or Black', () => {
    expect(formatNumberedSanLine(['Be2', 'O-O', 'O-O', 'Re8'], 12, 'w')).toBe(
      '12. Be2 O-O 13. O-O Re8'
    );
    expect(formatNumberedSanLine(['h6', 'Re1', 'Rfd8', 'h3'], 24, 'b')).toBe(
      '24... h6 25. Re1 Rfd8 26. h3'
    );
  });

  it('builds labeled CoachMoveContext for a Black blunder allowing White mate-in-2', () => {
    const ply: AnalyzedPly = {
      ply: 48,
      moveNumber: 24,
      side: 'b',
      san: 'Rac8',
      uci: 'a8c8',
      fenBefore: 'r4rk1/5ppp/8/8/8/8/5PPP/4R1K1 b - - 0 24',
      fenAfter: '2r2rk1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 1 25',
      evalBefore: { type: 'cp', value: 20 },
      evalAfter: { type: 'mate', value: 2 },
      winProbBefore: 47.5,
      winProbAfter: 0,
      winProbLoss: 47.5,
      centipawnLoss: 1480,
      accuracy: 0,
      classification: 'blunder',
      bestMoveUci: 'h7h6',
      bestMoveSan: 'h6',
      bestLineSan: ['h6', 'Re1', 'Rfd8'],
      tacticalPatterns: ['back-rank mate threat'],
    };
    const pvs: PrincipalVariation[] = [
      {
        multipv: 1,
        depth: 18,
        nodes: 1000,
        nps: 50000,
        score: { type: 'mate', value: 2 },
        pvUci: ['e1e8', 'f8e8', 'e8e8'],
        pvSan: ['Re8+', 'Rxe8', 'Rxe8#'],
      },
    ];

    const ctx = buildCoachMoveContext({
      ply,
      recentHistorySan: [],
      principalVariations: pvs,
    });

    expect(ctx.movingSide).toBe('Black');
    expect(ctx.opponentSide).toBe('White');
    expect(ctx.evalBeforeText).toBe('+0.20 (White advantage)');
    expect(ctx.evalAfterText).toBe('Mate in 2 for White');
    expect(ctx.winChanceSummary).toBe("Black's win chance: 47.5% -> 0.0%");
    expect(ctx.bestLineNumbered).toBe('24... h6 25. Re1 Rfd8');
    expect(ctx.principalVariations[0]?.scoreText).toBe('Mate in 2 for White');
    expect(ctx.principalVariations[0]?.pvNumbered).toBe('25. Re8+ Rxe8 26. Rxe8#');
  });

  it('builds labeled CoachMoveContext for a White move with Black PV starting on same moveNumber', () => {
    const ply: AnalyzedPly = {
      ply: 23,
      moveNumber: 12,
      side: 'w',
      san: 'Qe2',
      uci: 'd1e2',
      fenBefore: 'fen1',
      fenAfter: 'fen2',
      evalBefore: { type: 'cp', value: 45 },
      evalAfter: { type: 'cp', value: -620 },
      winProbBefore: 55.2,
      winProbAfter: 8.4,
      winProbLoss: 46.8,
      centipawnLoss: 665,
      accuracy: 0,
      classification: 'blunder',
      bestMoveUci: 'f1e2',
      bestMoveSan: 'Be2',
      bestLineSan: ['Be2', 'O-O'],
      tacticalPatterns: ['pinned piece'],
    };
    const pvs: PrincipalVariation[] = [
      {
        multipv: 1,
        depth: 18,
        nodes: 1000,
        nps: 50000,
        score: { type: 'cp', value: -620 },
        pvUci: ['c8g4', 'f2f3'],
        pvSan: ['Bg4', 'f3'],
      },
    ];

    const ctx = buildCoachMoveContext({
      ply,
      recentHistorySan: [],
      principalVariations: pvs,
    });

    expect(ctx.movingSide).toBe('White');
    expect(ctx.opponentSide).toBe('Black');
    expect(ctx.bestLineNumbered).toBe('12. Be2 O-O');
    expect(ctx.principalVariations[0]?.pvNumbered).toBe('12... Bg4 13. f3');
  });
});
