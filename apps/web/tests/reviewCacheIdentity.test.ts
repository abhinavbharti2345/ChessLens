import { describe, expect, it } from 'vitest';
import { positionCacheKey } from '@/database/positionCacheRepository';
import { gameHistory, reviewInputs, searchSignature, createProvenance } from '@/features/game-review/utils/reviewEngine';
import { useSettingsStore } from '@/stores/useSettingsStore';
import type { StoredGameRecord } from '@/database/db';

const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const game: StoredGameRecord = {
  source: 'pgn', pgn: '1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8 1/2-1/2',
  initialFen: start, whiteName: 'White', blackName: 'Black', result: '1/2-1/2',
  playedAt: 0, importedAt: 0, tags: [],
};

describe('review cache compatibility', () => {
  it('includes halfmove clock, known repetition history, and the search context', () => {
    const input = reviewInputs(game);
    const played = gameHistory(input);
    const board = input.parsed.moves.at(-1)!.fenAfter;
    expect(played.isDrawAfter(board)).toBe(true);
    expect(played.at(8).moves).toHaveLength(8);
    const engine = input.wasmIdentity;
    const provenance = createProvenance(game, input, engine, input.plan.workerCount);
    const context = { source: engine.source, signature: searchSignature(provenance, 1, 18), history: played.at(8) };
    const key = positionCacheKey(board, 2, 'lite', context);
    expect(key).not.toBe(positionCacheKey(board.replace(' 8 5', ' 99 5'), 2, 'lite', context));
    expect(key).not.toBe(positionCacheKey(board, 2, 'lite', { ...context, history: played.at(4) }));
    expect(key).not.toBe(positionCacheKey(board, 2, 'lite', { ...context, history: undefined }));
    expect(key).not.toBe(positionCacheKey(board, 1, 'lite', context));
    expect(context.signature).not.toBe(searchSignature({ ...provenance, requestedMode: 'adaptive' }, 1, 18));
    expect(context.signature).not.toBe(searchSignature({ ...provenance, engine: { ...engine, network: 'renamed-weights' } }, 1, 18));
    expect(context.signature).not.toBe(searchSignature({ ...provenance, engine: { ...engine, build: 'different-build' } }, 1, 18));
    expect(context.signature).not.toBe(searchSignature({ ...provenance, engine: { ...engine, source: 'native' } }, 1, 18));
    expect(context.signature).not.toBe(searchSignature({ ...provenance, threads: 2 }, 1, 18));
    expect(context.signature).not.toBe(searchSignature(provenance, 2, 18));
    expect(context.signature).not.toBe(searchSignature(provenance, 1, 12));
  });

  it('starts with WASM and Fixed selected', () => {
    const state = useSettingsStore.getState();
    expect(state.reviewBackend).toBe('wasm');
    expect(state.analysisMode).toBe('fixed');
  });

});
