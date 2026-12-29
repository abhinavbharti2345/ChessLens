import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CoachMoveContext, EvalResult } from '@chesslens/shared-types';
import { CoachOrchestrator } from '../services/coachOrchestrator';
import { useCoachStore } from '../store/useCoachStore';

const sampleFen = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
const sampleEval: EvalResult = {
  fen: sampleFen,
  normalizedFen: sampleFen,
  depth: 16,
  bestMoveUci: 'h5f7',
  bestMoveSan: 'Qxf7#',
  timestamp: 0,
  source: 'wasm-st',
  lines: [
    {
      multipv: 1,
      depth: 16,
      nodes: 1000,
      nps: 50000,
      score: { type: 'mate', value: 1 },
      pvUci: ['h5f7'],
      pvSan: ['Qxf7#'],
    },
  ],
};

describe('Hint Mode (useCoachStore)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    useCoachStore.getState().clearMessages();
  });

  it('tracks progressive 4-level hint state 1 -> 2 -> 3 -> 4 and resets cleanly', () => {
    useCoachStore.getState().setHintLevel(1, sampleFen);
    expect(useCoachStore.getState().hintLevel).toBe(1);
    expect(useCoachStore.getState().hintFen).toBe(sampleFen);
    expect(useCoachStore.getState().activeHintExplanation).toBeNull();

    useCoachStore.getState().setHintLevel(2, sampleFen);
    expect(useCoachStore.getState().hintLevel).toBe(2);
    expect(useCoachStore.getState().activeHintExplanation).toBeNull();

    useCoachStore.getState().setHintLevel(3, sampleFen);
    expect(useCoachStore.getState().hintLevel).toBe(3);
    expect(useCoachStore.getState().activeHintExplanation).toBeNull();

    useCoachStore.getState().setHintLevel(4, sampleFen);
    expect(useCoachStore.getState().hintLevel).toBe(4);

    useCoachStore.getState().resetHint();
    expect(useCoachStore.getState().hintLevel).toBe(0);
    expect(useCoachStore.getState().hintFen).toBeNull();
    expect(useCoachStore.getState().activeHintExplanation).toBeNull();
  });

  it('calls AI coach at Level 4 Reveal with bestMoveSan and discards stale responses', async () => {
    const spy = vi
      .spyOn(CoachOrchestrator.prototype, 'streamWithFallback')
      .mockImplementation(async (req, onChunk) => {
        expect(req.mode).toBe('explain_move');
        expect(req.moveContext?.bestMoveSan).toBe('Qxf7#');
        onChunk({ text: 'Qxf7# delivers immediate checkmate.' });
        return {
          fullText: 'Qxf7# delivers immediate checkmate.',
          model: 'qwen3:8b',
          durationMs: 40,
          isFallback: false,
        };
      });

    await useCoachStore.getState().explainHintMove({
      fen: sampleFen,
      evalResult: sampleEval,
      isStillCurrent: () => true,
    });

    expect(spy).toHaveBeenCalledTimes(1);
    expect(useCoachStore.getState().activeHintExplanation?.text).toContain('checkmate');

    // Stale check: position changed mid-stream
    let current = true;
    spy.mockImplementationOnce(async (_req, onChunk) => {
      onChunk({ text: 'Partial' });
      current = false;
      return {
        fullText: 'Stale hint',
        model: 'qwen3:8b',
        durationMs: 20,
        isFallback: false,
      };
    });

    await useCoachStore.getState().explainHintMove({
      fen: sampleFen,
      evalResult: sampleEval,
      isStillCurrent: () => current,
    });

    expect(useCoachStore.getState().activeHintExplanation).toBeNull();
  });

  it('aligns Hint Level 4 principalVariations strictly to fenAfter and puts fenBefore candidates in alternativeLinesBefore', async () => {
    const startAfterE4E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    const multiEval: EvalResult = {
      fen: startAfterE4E5,
      normalizedFen: startAfterE4E5,
      depth: 18,
      bestMoveUci: 'g1f3',
      bestMoveSan: 'Nf3',
      timestamp: 0,
      source: 'wasm-st',
      lines: [
        {
          multipv: 1,
          depth: 18,
          nodes: 2000,
          nps: 80000,
          score: { type: 'cp', value: 28 },
          pvUci: ['g1f3', 'b8c6', 'f1b5'],
          pvSan: ['Nf3', 'Nc6', 'Bb5'],
        },
        {
          multipv: 2,
          depth: 18,
          nodes: 2000,
          nps: 80000,
          score: { type: 'cp', value: 22 },
          pvUci: ['f1c4', 'g8f6'],
          pvSan: ['Bc4', 'Nf6'],
        },
      ],
    };

    let capturedCtx: CoachMoveContext | undefined;
    vi.spyOn(CoachOrchestrator.prototype, 'streamWithFallback').mockImplementation(
      async (req, onChunk) => {
        capturedCtx = req.moveContext;
        onChunk({ text: 'Nf3 develops with tempo.' });
        return {
          fullText: 'Nf3 develops with tempo.',
          model: 'qwen3:8b',
          durationMs: 25,
          isFallback: false,
        };
      }
    );

    await useCoachStore.getState().explainHintMove({
      fen: startAfterE4E5,
      evalResult: multiEval,
      isStillCurrent: () => true,
    });

    expect(capturedCtx?.bestLineNumbered).toBe('2. Nf3 Nc6 3. Bb5');
    // Post-bestMove continuation must start on opponent turn (2... Nc6), NOT reverse turn dots onto 2. Nf3
    expect(capturedCtx?.principalVariations[0]?.pvSan).toEqual(['Nc6', 'Bb5']);
    expect(capturedCtx?.principalVariations[0]?.pvNumbered).toBe('2... Nc6 3. Bb5');
    // Alternative lines from fenBefore live in alternativeLinesBefore with White's dot (2. Bc4)
    expect(capturedCtx?.alternativeLinesBefore?.[0]?.pvNumbered).toBe('2. Bc4 Nf6');
  });
});
