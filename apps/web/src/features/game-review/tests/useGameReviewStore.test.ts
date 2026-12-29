import { describe, expect, it } from 'vitest';
import type { AnalyzedPly, EvalResult } from '@chesslens/shared-types';
import type { StoredGameRecord } from '@/database/db';
import {
  computeReviewSummaryStats,
  resolveFallbackEvalAfter,
  useGameReviewStore,
} from '../store/useGameReviewStore';

describe('useGameReviewStore', () => {
  it('resets isAnalyzing cleanly when stopFullAnalysis is called', () => {
    useGameReviewStore.setState({ isAnalyzing: true, progress: 45 });
    useGameReviewStore.getState().stopFullAnalysis();
    expect(useGameReviewStore.getState().isAnalyzing).toBe(false);
  });

  it('propagates evalBefore for skipped forced moves instead of injecting fake 0.0', () => {
    const evalBefore: EvalResult = {
      fen: '4k2r/8/8/8/8/8/8/4K3 w k - 0 1',
      normalizedFen: '4k2r/8/8/8/8/8/8/4K3 w k -',
      depth: 18,
      lines: [
        {
          multipv: 1,
          depth: 18,
          score: { type: 'cp', value: -650 },
          pvUci: ['e1f1'],
          pvSan: ['Kf1'],
          nodes: 100,
          nps: 1000,
        },
      ],
      bestMoveUci: 'e1f1',
      bestMoveSan: 'Kf1',
      timestamp: 0,
      source: 'wasm-mt',
    };
    const resolved = resolveFallbackEvalAfter({
      evalsByPly: new Map(),
      ply: 20,
      san: 'Kf1',
      fenAfter: '4k2r/8/8/8/8/8/8/5K2 b k - 1 1',
      legalMoveCount: 1,
      evalBefore,
      neutralEval: (fen) => ({
        ...evalBefore,
        fen,
        lines: [{ ...evalBefore.lines[0]!, score: { type: 'cp', value: 0 } }],
      }),
    });
    expect(resolved.lines[0]?.score).toEqual({ type: 'cp', value: -650 });
  });

  it('excludes book and forced moves from aggregate game accuracy when evaluated moves exist', () => {
    const makePly = (
      ply: number,
      side: 'w' | 'b',
      classification: AnalyzedPly['classification'],
      accuracy: number
    ): AnalyzedPly => ({
      ply,
      moveNumber: Math.ceil(ply / 2),
      side,
      san: 'e4',
      uci: 'e2e4',
      fenBefore: '8/8/8/8/8/8/8/8 w - - 0 1',
      fenAfter: '8/8/8/8/8/8/8/8 b - - 0 1',
      evalBefore: { type: 'cp', value: 0 },
      evalAfter: { type: 'cp', value: 0 },
      winProbBefore: 50,
      winProbAfter: 50,
      winProbLoss: 0,
      centipawnLoss: 0,
      accuracy,
      classification,
      bestMoveUci: 'e2e4',
      bestMoveSan: 'e4',
      tacticalPatterns: [],
    });

    const plies = [
      makePly(1, 'w', 'book', 100),
      makePly(2, 'b', 'book', 100),
      makePly(3, 'w', 'mistake', 50),
      makePly(4, 'b', 'forced', 100),
      makePly(5, 'w', 'mistake', 50),
      makePly(6, 'b', 'good', 80),
    ];

    const game = {
      source: 'pgn',
      pgn: '',
      initialFen: '',
      whiteName: 'W',
      blackName: 'B',
      whiteElo: 1500,
      blackElo: 1500,
      result: '1/2-1/2',
      playedAt: 0,
      importedAt: 0,
      tags: [],
    } satisfies StoredGameRecord;

    const stats = computeReviewSummaryStats(plies, game);
    expect(stats.whiteAccuracy).toBeCloseTo(50.0, 1);
    expect(stats.blackAccuracy).toBeCloseTo(80.0, 1);
  });
});
