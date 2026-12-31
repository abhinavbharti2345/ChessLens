import { afterEach, describe, expect, it, vi } from 'vitest';
import { STANDARD_START_FEN } from '@chesslens/chess-core';
import type { AnalyzedPly } from '@chesslens/shared-types';
import { db, type MistakePuzzleRecord, type StoredAnalysisRecord } from '@/database/db';
import { saveCompletedReview } from '@/database/analysisRepository';
import { savePuzzlesForGame } from '@/database/puzzleRepository';

function makeBlunderPly(ply: number): AnalyzedPly {
  return {
    ply,
    moveNumber: Math.ceil(ply / 2),
    side: ply % 2 === 1 ? 'w' : 'b',
    san: 'Qh5',
    uci: 'd1h5',
    fenBefore: STANDARD_START_FEN,
    fenAfter: STANDARD_START_FEN,
    evalBefore: { type: 'cp', value: 20 },
    evalAfter: { type: 'cp', value: -250 },
    winProbBefore: 52,
    winProbAfter: 25,
    winProbLoss: 27,
    centipawnLoss: 270,
    accuracy: 25,
    classification: 'blunder',
    bestMoveUci: 'g1f3',
    bestMoveSan: 'Nf3',
    tacticalPatterns: ['hanging_piece'],
  };
}

function makeAnalysis(gameId: number, plies: AnalyzedPly[]): StoredAnalysisRecord {
  return {
    gameId,
    analyzedAt: Date.now(),
    classificationVersion: 2,
    analysisMode: 'fixed',
    engineVariant: 'lite',
    preset: 'standard',
    depth: 18,
    multipv: 2,
    whiteAccuracy: 75,
    blackAccuracy: 80,
    plies,
  };
}

describe('atomic review persistence and puzzle preservation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('preserves existing and manually created puzzles on reanalysis without deleting any', async () => {
    const existing: MistakePuzzleRecord[] = [
      {
        id: 1,
        gameId: 7,
        ply: 5,
        fen: STANDARD_START_FEN,
        playedMoveSan: 'Qh5',
        bestMoveSan: 'Nf3',
        bestMoveUci: 'g1f3',
        wpl: 27,
        difficulty: 'easy',
        theme: ['manual_custom'],
        status: 'solved',
        attempts: 2,
        nextReviewAt: 1000,
      },
      {
        id: 2,
        gameId: 7,
        ply: 99, // manual or unrelated ply not produced by current reanalysis
        fen: STANDARD_START_FEN,
        playedMoveSan: 'a3',
        bestMoveSan: 'e4',
        bestMoveUci: 'e2e4',
        wpl: 15,
        difficulty: 'medium',
        theme: ['custom'],
        status: 'learning',
        attempts: 1,
        nextReviewAt: 2000,
      },
    ];
    const bulkAdd = vi.spyOn(db.puzzles, 'bulkAdd').mockResolvedValue(undefined as never);
    const delSpy = vi.spyOn(db.puzzles, 'delete');
    const bulkDelSpy = vi.spyOn(db.puzzles, 'bulkDelete');
    vi.spyOn(db.puzzles, 'where').mockReturnValue({
      equals: () => ({ toArray: async () => existing }),
    } as unknown as ReturnType<typeof db.puzzles.where>);

    const added = await savePuzzlesForGame(7, [makeBlunderPly(5), makeBlunderPly(9)], 'w');
    expect(added).toBe(1);
    expect(bulkAdd).toHaveBeenCalledOnce();
    expect(bulkAdd.mock.calls[0]![0]).toHaveLength(1);
    expect(bulkAdd.mock.calls[0]![0][0]!.ply).toBe(9);
    expect(delSpy).not.toHaveBeenCalled();
    expect(bulkDelSpy).not.toHaveBeenCalled();
  });

  it('aborts a queued transaction on cancellation without leaving an unhandled rejection', async () => {
    let rejectTx: (reason: unknown) => void;
    const txAbort = vi.fn();
    vi.spyOn(db, 'transaction').mockImplementation((async (...args: unknown[]) => {
      const cb = args[3] as (tx: { active: boolean; abort: () => void }) => unknown;
      return new Promise((_resolve, reject) => {
        rejectTx = reject;
        void cb({ active: true, abort: txAbort });
      });
    }) as typeof db.transaction);
    vi.spyOn(db.analyses, 'put').mockImplementation((() => new Promise(() => {})) as never);

    const controller = new AbortController();
    const saving = saveCompletedReview(makeAnalysis(7, [makeBlunderPly(5)]), 'w', controller.signal);
    await Promise.resolve();
    controller.abort(new DOMException('Cancelled by user', 'AbortError'));
    rejectTx!(new DOMException('Transaction aborted', 'AbortError'));

    await expect(saving).rejects.toThrow(/Cancelled by user|AbortError/);
    expect(txAbort).toHaveBeenCalledOnce();
  });

  it('rejects immediately if signal is already aborted before starting transaction', async () => {
    const txSpy = vi.spyOn(db, 'transaction');
    const controller = new AbortController();
    controller.abort(new DOMException('Already cancelled', 'AbortError'));
    await expect(
      saveCompletedReview(makeAnalysis(7, [makeBlunderPly(5)]), 'w', controller.signal)
    ).rejects.toThrow(/Already cancelled/);
    expect(txSpy).not.toHaveBeenCalled();
  });
});
