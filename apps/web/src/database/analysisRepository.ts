import { CACHE_VERSIONS } from '@chesslens/shared-config';
import { db, type StoredAnalysisRecord } from '@/database/db';
import { savePuzzlesForGame } from '@/database/puzzleRepository';
import type { Side } from '@chesslens/shared-types';

export async function saveCompletedReview(
  analysis: StoredAnalysisRecord, userSide: Side | undefined, signal: AbortSignal,
): Promise<void> {
  // Commit the review and its new puzzles together. Cancellation must also
  // invalidate a write that was queued behind another IndexedDB transaction.
  const combined = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    combined.abort(new Error('Timed out saving the review and puzzles. Please retry.'));
  }, 30_000);
  const forwardAbort = () => combined.abort(signal.reason);
  if (signal.aborted) {
    forwardAbort();
  } else {
    signal.addEventListener('abort', forwardAbort, { once: true });
  }
  const pending = combined.signal;
  let abortWrite: (() => void) | undefined;
  let rejectBlocked: (reason: unknown) => void;
  const blocked = new Promise<never>((_, reject) => { rejectBlocked = reject; });
  const abort = () => {
    abortWrite?.();
    rejectBlocked(pending.reason);
  };
  try {
    if (pending.aborted) throw pending.reason;
    pending.addEventListener('abort', abort, { once: true });
    const write = db.transaction('rw', db.analyses, db.puzzles, async (transaction) => {
      if (pending.aborted) throw pending.reason;
      abortWrite = () => {
        if (transaction.active) transaction.abort();
      };
      await saveGameAnalysis(analysis);
      if (pending.aborted) throw pending.reason;
      await savePuzzlesForGame(analysis.gameId, analysis.plies, userSide);
      if (pending.aborted) throw pending.reason;
    });
    void write.catch(() => {});
    await Promise.race([write, blocked]);
  } catch (error) {
    if (timedOut) throw new Error('Timed out saving the review and puzzles. Please retry.');
    throw error;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', forwardAbort);
    pending.removeEventListener('abort', abort);
  }
}

export async function getGameAnalysis(gameId: number): Promise<StoredAnalysisRecord | undefined> {
  const record = await db.analyses.get(gameId);
  if (!record) return undefined;
  // Invalidate pre-Phase-5A/5B cached analyses so stale accuracy/classifications are never reused
  if (record.classificationVersion !== CACHE_VERSIONS.ANALYSIS_CLASSIFICATION_VERSION) {
    return undefined;
  }
  return record;
}

export async function listAllAnalyses(): Promise<StoredAnalysisRecord[]> {
  const all = await db.analyses.toArray();
  return all.filter(
    (record) => record.classificationVersion === CACHE_VERSIONS.ANALYSIS_CLASSIFICATION_VERSION
  );
}

export async function saveGameAnalysis(analysis: StoredAnalysisRecord): Promise<void> {
  await db.analyses.put({
    ...analysis,
    classificationVersion: CACHE_VERSIONS.ANALYSIS_CLASSIFICATION_VERSION,
  });
}
