import { describe, expect, it } from 'vitest';
import type { AnalyzedPly, PrincipalVariation } from '@chesslens/shared-types';
import {
  describePlayedMove,
  formatCoachEvalText,
  formatContinuationType,
  formatNumberedSanLine,
  serializeMoveContextForLlm,
} from '../services/coachContextLabels';
import { buildCoachMoveContext } from '../store/useCoachStore';

describe('coachContextLabels', () => {
  it('formats ordinary cp evals and mate scores into plain words for both sides', () => {
    expect(formatCoachEvalText({ type: 'cp', value: 20 })).toBe('White is slightly better (+0.20)');
    expect(formatCoachEvalText({ type: 'cp', value: -135 })).toBe('Black is clearly better (-1.35)');
    expect(formatCoachEvalText({ type: 'cp', value: -620 })).toBe('Black is winning (-6.20)');
    expect(formatCoachEvalText({ type: 'cp', value: 10 })).toBe('Position is equal (+0.10)');
    expect(formatCoachEvalText({ type: 'mate', value: 2 })).toBe('White has a forced mate in 2');
    expect(formatCoachEvalText({ type: 'mate', value: -3 })).toBe('Black has a forced mate in 3');
  });

  it('labels continuationType as forced mate only for mate scores', () => {
    expect(formatContinuationType({ type: 'mate', value: 2 })).toBe('forced mate');
    expect(formatContinuationType({ type: 'cp', value: 180 })).toBe(
      'one possible continuation, not forced'
    );
  });

  it('describes capture and check flags for played moves', () => {
    expect(describePlayedMove('Rac8', 24, 'b')).toEqual({
      isCapture: false,
      isCheck: false,
      summary: '24... Rac8 (not a capture, not a check)',
    });
    expect(describePlayedMove('Nxd5+', 14, 'w')).toEqual({
      isCapture: true,
      isCheck: true,
      summary: '14. Nxd5+ (capture, check)',
    });
  });

  it('numbers SAN lines accurately starting from White or Black', () => {
    expect(formatNumberedSanLine(['Be2', 'O-O', 'O-O', 'Re8'], 12, 'w')).toBe(
      '12. Be2 O-O 13. O-O Re8'
    );
    expect(formatNumberedSanLine(['h6', 'Re1', 'Rfd8', 'h3'], 24, 'b')).toBe(
      '24... h6 25. Re1 Rfd8 26. h3'
    );
  });

  it('builds labeled CoachMoveContext and strips raw evals in serializeMoveContextForLlm', () => {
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
    expect(ctx.playedMoveSummary).toBe('24... Rac8 (not a capture, not a check)');
    expect(ctx.evalBeforeText).toBe('White is slightly better (+0.20)');
    expect(ctx.evalAfterText).toBe('White has a forced mate in 2');
    expect(ctx.winChanceSummary).toBe("Black's win chance: 47.5% -> 0.0%");
    expect(ctx.bestLineNumbered).toBe('24... h6 25. Re1 Rfd8');
    expect(ctx.principalVariations[0]?.continuationType).toBe('forced mate');
    expect(ctx.principalVariations[0]?.pvNumbered).toBe('25. Re8+ Rxe8 26. Rxe8#');

    const llmPayload = serializeMoveContextForLlm(ctx);
    expect(llmPayload).toBeDefined();
    expect(llmPayload?.evalBefore).toBeUndefined();
    expect(llmPayload?.evalAfter).toBeUndefined();
    expect(llmPayload?.evalBeforeText).toBe('White is slightly better (+0.20)');
  });
});
