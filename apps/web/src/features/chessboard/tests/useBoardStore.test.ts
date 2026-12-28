import { beforeEach, describe, expect, it } from 'vitest';
import { useBoardStore } from '../store/useBoardStore';

describe('useBoardStore', () => {
  beforeEach(() => {
    useBoardStore.getState().resetBoard();
  });

  it('loads PGN and navigates mainline moves', () => {
    useBoardStore.getState().loadPgn('1. e4 e5 2. Nf3 Nc6');
    expect(useBoardStore.getState().mainlineMoves).toHaveLength(4);
    expect(useBoardStore.getState().currentPly).toBe(0);

    useBoardStore.getState().nextMove();
    expect(useBoardStore.getState().currentPly).toBe(1);
    expect(useBoardStore.getState().getLastMoveSquares()).toEqual({ from: 'e2', to: 'e4' });

    useBoardStore.getState().lastMove();
    expect(useBoardStore.getState().currentPly).toBe(4);

    useBoardStore.getState().firstMove();
    expect(useBoardStore.getState().currentPly).toBe(0);
  });

  it('creates and exits an exploratory variation branch without mutating mainline', () => {
    useBoardStore.getState().loadPgn('1. e4 e5 2. Nf3 Nc6');
    useBoardStore.getState().goToPly(1); // after 1. e4

    const ok = useBoardStore.getState().playUserMove('c7', 'c5');
    expect(ok).toBe(true);
    expect(useBoardStore.getState().variation?.moves[0]?.san).toBe('c5');
    expect(useBoardStore.getState().mainlineMoves).toHaveLength(4);

    useBoardStore.getState().exitVariation();
    expect(useBoardStore.getState().variation).toBeNull();
    expect(useBoardStore.getState().currentPly).toBe(1);
  });
});
