import { beforeEach, describe, expect, it } from 'vitest';
import type { PrincipalVariation } from '@chesslens/shared-types';
import { useBoardStore } from '@/features/chessboard';
import { syncArrowsFromLines } from '../store/useEngineStore';

function makeLine(multipv: number, uci: string, cp: number): PrincipalVariation {
  return {
    multipv,
    depth: 18,
    score: { type: 'cp', value: cp },
    pvUci: [uci],
    pvSan: [uci],
    nodes: 1000,
    nps: 10000,
  };
}

describe('syncArrowsFromLines', () => {
  beforeEach(() => {
    useBoardStore.getState().resetBoard();
    useBoardStore.getState().setArrows([]);
  });

  it('discards stale arrows when expectedFen does not match the current board FEN', () => {
    const staleFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    syncArrowsFromLines([makeLine(1, 'e7e5', 0)], staleFen);
    expect(useBoardStore.getState().arrows).toEqual([]);
  });

  it('filters out weak PV2/PV3 arrows more than 10 win-prob points below PV1', () => {
    const currentFen = useBoardStore.getState().getCurrentFen();
    // PV1 (+250 cp ~71.5% win) vs PV2 (+220 cp ~69.2% -> kept) vs PV3 (-300 cp ~24.9% -> filtered)
    syncArrowsFromLines(
      [makeLine(1, 'e2e4', 250), makeLine(2, 'd2d4', 220), makeLine(3, 'a2a3', -300)],
      currentFen
    );

    const arrows = useBoardStore.getState().arrows;
    expect(arrows).toHaveLength(2);
    // Reversed order: PV1 (e2e4) is drawn last (on top)
    expect(arrows.map((a) => `${a.from}${a.to}`)).toEqual(['d2d4', 'e2e4']);
  });
});
