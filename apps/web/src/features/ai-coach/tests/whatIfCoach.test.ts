import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ParsedMove } from '@chesslens/chess-core';
import type { EvalResult } from '@chesslens/shared-types';
import { useBoardStore } from '@/features/chessboard';
import { CoachOrchestrator } from '../services/coachOrchestrator';
import { useCoachStore } from '../store/useCoachStore';

const sampleMove: ParsedMove = {
  ply: 2,
  moveNumber: 1,
  side: 'b',
  san: 'f6',
  uci: 'f7f6',
  from: 'f7',
  to: 'f6',
  fenBefore: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
  fenAfter: 'rnbqkbnr/ppppp1pp/5p2/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
  isCapture: false,
  isCheck: false,
};

const evalBefore: EvalResult = {
  fen: sampleMove.fenBefore,
  normalizedFen: sampleMove.fenBefore,
  depth: 18,
  bestMoveUci: 'e7e5',
  bestMoveSan: 'e5',
  timestamp: Date.now(),
  source: 'wasm-mt',
  lines: [
    {
      multipv: 1,
      depth: 18,
      nodes: 1000,
      nps: 50000,
      score: { type: 'cp', value: 25 },
      pvUci: ['e7e5', 'g1f3'],
      pvSan: ['e5', 'Nf3'],
    },
  ],
};

const evalAfter: EvalResult = {
  fen: sampleMove.fenAfter,
  normalizedFen: sampleMove.fenAfter,
  depth: 18,
  bestMoveUci: 'd2d4',
  bestMoveSan: 'd4',
  timestamp: Date.now(),
  source: 'wasm-mt',
  lines: [
    {
      multipv: 1,
      depth: 18,
      nodes: 1200,
      nps: 60000,
      score: { type: 'cp', value: 180 },
      pvUci: ['d2d4', 'g7g5', 'd1h5'],
      pvSan: ['d4', 'g5', 'Qh5+'],
    },
  ],
};

describe('What-If Coach Mode', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    useCoachStore.getState().clearMessages();
    useBoardStore.getState().resetBoard();
  });

  it('rejects illegal moves in useBoardStore before calling any engine or coach', () => {
    useBoardStore.getState().resetBoard();
    const ok = useBoardStore.getState().playUserMove('e2', 'e5');
    expect(ok).toBe(false);
    expect(useBoardStore.getState().variation).toBeNull();
  });

  it('sends evalBefore, evalAfter, and PV to coach in what_if mode and stores refutation PV', async () => {
    const streamSpy = vi
      .spyOn(CoachOrchestrator.prototype, 'streamWithFallback')
      .mockImplementation(async (req, onChunk) => {
        expect(req.mode).toBe('what_if');
        expect(req.moveContext?.playerMoveSan).toBe('f6');
        expect(req.moveContext?.evalBefore).toEqual({ type: 'cp', value: 25 });
        expect(req.moveContext?.evalAfter).toEqual({ type: 'cp', value: 180 });
        expect(req.moveContext?.bestLine).toEqual(['e5', 'Nf3']);
        expect(req.moveContext?.principalVariations[0]?.pvSan).toEqual(['d4', 'g5', 'Qh5+']);
        onChunk({ text: 'Playing f6 weakens the e8-h5 diagonal.' });
        return {
          fullText: 'Playing f6 weakens the e8-h5 diagonal.',
          model: 'qwen3:8b',
          durationMs: 100,
          isFallback: false,
        };
      });

    await useCoachStore.getState().explainWhatIfMove({
      move: sampleMove,
      evalBefore,
      evalAfter,
      isStillCurrent: () => true,
    });

    expect(streamSpy).toHaveBeenCalledTimes(1);
    const whatIf = useCoachStore.getState().activeWhatIfExplanation;
    expect(whatIf).not.toBeNull();
    expect(whatIf?.san).toBe('f6');
    expect(whatIf?.refutationPvSan).toEqual(['d4', 'g5', 'Qh5+']);
    expect(whatIf?.text).toContain('weakens the e8-h5 diagonal');
  });

  it('discards stale What-If results when position changes mid-stream', async () => {
    let current = true;
    vi.spyOn(CoachOrchestrator.prototype, 'streamWithFallback').mockImplementation(
      async (_req, onChunk) => {
        onChunk({ text: 'Partial...' });
        current = false; // User stepped away before completion
        return {
          fullText: 'Stale explanation',
          model: 'qwen3:8b',
          durationMs: 50,
          isFallback: false,
        };
      }
    );

    await useCoachStore.getState().explainWhatIfMove({
      move: sampleMove,
      evalBefore,
      evalAfter,
      isStillCurrent: () => current,
    });

    expect(useCoachStore.getState().activeWhatIfExplanation).toBeNull();
  });
});
