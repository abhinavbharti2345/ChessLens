import { afterEach, describe, expect, it, vi } from 'vitest';
import { STANDARD_START_FEN } from '@chesslens/chess-core';
import type { AnalyzedPly } from '@chesslens/shared-types';
import { OllamaDirectProvider } from '@/services/ai/OllamaProvider';
import { trimCoachConversationHistory } from '../services/coachContextLabels';
import { buildCoachMoveContext, useCoachStore } from '../store/useCoachStore';

const samplePly: AnalyzedPly = {
  ply: 1,
  moveNumber: 1,
  side: 'w',
  san: 'f3',
  uci: 'f2f3',
  fenBefore: STANDARD_START_FEN,
  fenAfter: 'rnbqkbnr/pppppppp/8/8/8/5P2/PPPPP1PP/RNBQKBNR b KQkq - 0 1',
  evalBefore: { type: 'cp', value: 20 },
  evalAfter: { type: 'cp', value: -140 },
  winProbBefore: 52,
  winProbAfter: 34,
  winProbLoss: 18,
  centipawnLoss: 160,
  accuracy: 42,
  bestMoveUci: 'e2e4',
  bestMoveSan: 'e4',
  bestLineSan: ['e4', 'e5'],
  classification: 'mistake',
  tacticalPatterns: ['weakened king diagonal'],
};

describe('Coach Reliability', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    useCoachStore.getState().clearMessages();
  });

  it('trims oldest conversation history to fit token budget while always keeping engine facts', () => {
    const systemPrompt = 'S'.repeat(2000);
    const engineFactsUser = JSON.stringify({
      evalAfterText: 'White is winning (+4.20)',
      bestMoveSan: 'Qh5',
      padding: 'F'.repeat(7500),
    });
    const history = [
      { role: 'user' as const, content: `old-1-${'a'.repeat(1200)}` },
      { role: 'assistant' as const, content: `old-2-${'b'.repeat(800)}` },
      { role: 'user' as const, content: 'latest follow-up question' },
    ];

    const kept = trimCoachConversationHistory(history, {
      systemPrompt,
      userPrompt: engineFactsUser,
      maxTotalChars: 11_000,
    });
    expect(kept.map((t) => t.content)).toEqual([
      `old-2-${'b'.repeat(800)}`,
      'latest follow-up question',
    ]);
  });

  it('trims OllamaDirectProvider chat payloads while keeping moveContext engine facts intact', async () => {
    let sentBody: { messages?: Array<{ role: string; content: string }> } | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      sentBody = JSON.parse(String(init?.body ?? '{}'));
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode(JSON.stringify({ message: { content: 'Stockfish prefers e4.' } }) + '\n')
          );
          controller.close();
        },
      });
      return new Response(stream, { status: 200 });
    });

    const provider = new OllamaDirectProvider('http://127.0.0.1:11434', 'qwen3:8b');
    const longHistory = Array.from({ length: 12 }, (_, idx) => ({
      role: (idx % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: `turn-${idx}-${'x'.repeat(1100)}`,
    }));

    const moveContext = buildCoachMoveContext({
      ply: samplePly,
      recentHistorySan: ['f3'],
      principalVariations: [],
    });

    await provider.streamCompletion(
      {
        mode: 'chat',
        skillLevel: 'intermediate',
        userMessage: 'What now?',
        conversationHistory: longHistory,
        moveContext,
      },
      () => {}
    );

    const msgs = sentBody!.messages!;
    expect(msgs[0]?.role).toBe('system');
    const userPayloadMsg = msgs[msgs.length - 1]!;
    expect(userPayloadMsg.role).toBe('user');
    expect(userPayloadMsg.content).toContain('"bestMoveSan":"e4"');
    expect(userPayloadMsg.content).toContain('"classification":"mistake"');
    const totalChars = msgs.reduce((sum, m) => sum + m.content.length, 0);
    expect(totalChars).toBeLessThanOrEqual(11_000);
    expect(msgs.length).toBeLessThan(2 + longHistory.length);
  });

  it('never lets AI explanation text override Stockfish evaluation or classification', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    await useCoachStore.getState().explainAnalyzedMove({
      gameId: 1,
      ply: samplePly,
      recentHistorySan: ['f3'],
      principalVariations: [],
    });

    expect(samplePly.classification).toBe('mistake');
    expect(samplePly.evalAfter).toEqual({ type: 'cp', value: -140 });
    expect(samplePly.bestMoveSan).toBe('e4');
    const explanation = useCoachStore.getState().activeMoveExplanation;
    expect(explanation?.text).toContain('e4');
  });
});
