import { create } from 'zustand';
import type {
  AIHealthStatus,
  AnalyzedPly,
  CoachMoveContext,
  MoveClassification,
  PrincipalVariation,
} from '@chesslens/shared-types';
import {
  getCachedAiExplanation,
  setCachedAiExplanation,
} from '@/database/aiCacheRepository';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { CoachOrchestrator } from '../services/coachOrchestrator';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  isFallback?: boolean;
  validationFen?: string | null;
}

export interface ActiveMoveExplanation {
  ply: number;
  text: string;
  isFallback: boolean;
  validationFen: string;
}

const KEY_MOMENTS = new Set<MoveClassification>([
  'brilliant',
  'great',
  'inaccuracy',
  'mistake',
  'blunder',
]);

export function isKeyMomentClassification(cls: MoveClassification): boolean {
  return KEY_MOMENTS.has(cls);
}

export function buildCoachMoveContext(params: {
  ply: AnalyzedPly;
  recentHistorySan: string[];
  principalVariations: PrincipalVariation[];
  opening?: { eco: string; name: string } | null;
}): CoachMoveContext {
  const { ply, recentHistorySan, principalVariations, opening } = params;
  return {
    fenBefore: ply.fenBefore,
    fenAfter: ply.fenAfter,
    ply: ply.ply,
    moveNumber: ply.moveNumber,
    sideToMove: ply.side,
    playerMoveSan: ply.san,
    playerMoveUci: ply.uci,
    bestMoveSan: ply.bestMoveSan,
    bestMoveUci: ply.bestMoveUci,
    classification: ply.classification,
    evalBefore: ply.evalBefore,
    evalAfter: ply.evalAfter,
    winProbBefore: ply.winProbBefore,
    winProbAfter: ply.winProbAfter,
    centipawnLoss: Math.round(ply.centipawnLoss),
    winProbLoss: Number(ply.winProbLoss.toFixed(1)),
    principalVariations: principalVariations.slice(0, 3).map((pv) => ({
      multipv: pv.multipv,
      score: pv.score,
      pvSan: pv.pvSan.slice(0, 6),
    })),
    tacticalPatterns: ply.tacticalPatterns,
    openingName: opening?.name,
    ecoCode: opening?.eco,
    recentMoveHistorySan: recentHistorySan,
  };
}

interface CoachState {
  messages: ChatMessage[];
  activeMoveExplanation: ActiveMoveExplanation | null;
  gameSummaryText: string | null;
  autoExplainKeyMoments: boolean;
  isStreaming: boolean;
  isThinking: boolean;
  healthStatus: AIHealthStatus | null;
  activeStreamText: string;

  setAutoExplainKeyMoments: (enabled: boolean) => void;
  checkHealth: () => Promise<void>;
  explainAnalyzedMove: (params: {
    gameId: number;
    ply: AnalyzedPly;
    recentHistorySan: string[];
    principalVariations: PrincipalVariation[];
    opening?: { eco: string; name: string } | null;
  }) => Promise<void>;
  summarizeGame: (params: {
    gameId: number;
    whiteName: string;
    blackName: string;
    result: string;
    whiteAccuracy: number | null;
    blackAccuracy: number | null;
    opening?: { eco: string; name: string } | null;
    plies: AnalyzedPly[];
  }) => Promise<void>;
  sendChat: (userMessage: string, moveContext?: CoachMoveContext) => Promise<void>;
  stopStreaming: () => void;
  clearMessages: () => void;
}

let coachAbortController: AbortController | null = null;

function getOrchestrator(): CoachOrchestrator {
  const { ollamaBaseUrl, aiModel } = useSettingsStore.getState();
  return new CoachOrchestrator(ollamaBaseUrl, aiModel);
}

export const useCoachStore = create<CoachState>((set, get) => ({
  messages: [],
  activeMoveExplanation: null,
  gameSummaryText: null,
  autoExplainKeyMoments: false,
  isStreaming: false,
  isThinking: false,
  healthStatus: null,
  activeStreamText: '',

  setAutoExplainKeyMoments: (autoExplainKeyMoments) => set({ autoExplainKeyMoments }),

  clearMessages: () =>
    set({
      messages: [],
      activeMoveExplanation: null,
      gameSummaryText: null,
      activeStreamText: '',
      isStreaming: false,
    }),

  stopStreaming: () => {
    coachAbortController?.abort();
    coachAbortController = null;
    set({ isStreaming: false, isThinking: false });
  },

  checkHealth: async () => {
    const status = await getOrchestrator().checkHealth();
    set({ healthStatus: status });
  },

  explainAnalyzedMove: async ({
    gameId,
    ply,
    recentHistorySan,
    principalVariations,
    opening,
  }) => {
    coachAbortController?.abort();
    const controller = new AbortController();
    coachAbortController = controller;

    const { skillLevel } = useSettingsStore.getState();

    const cached = await getCachedAiExplanation(gameId, ply.ply, skillLevel);
    if (controller.signal.aborted) return;

    if (cached) {
      set({
        isStreaming: false,
        isThinking: false,
        activeStreamText: '',
        activeMoveExplanation: {
          ply: ply.ply,
          text: cached.responseText,
          isFallback: cached.isFallback,
          validationFen: ply.fenBefore,
        },
      });
      return;
    }

    const moveContext = buildCoachMoveContext({
      ply,
      recentHistorySan,
      principalVariations,
      opening,
    });

    set({
      isStreaming: true,
      isThinking: false,
      activeStreamText: '',
      activeMoveExplanation: null,
    });

    try {
      const result = await getOrchestrator().streamWithFallback(
        {
          mode: 'explain_move',
          skillLevel,
          moveContext,
        },
        (chunk) => {
          if (controller.signal.aborted) return;
          if (chunk.isThinking) {
            set({ isThinking: true });
            return;
          }
          set((s) => ({
            isThinking: false,
            activeStreamText: s.activeStreamText + chunk.text,
          }));
        },
        controller.signal
      );

      if (controller.signal.aborted) return;

      set({
        isStreaming: false,
        isThinking: false,
        activeStreamText: '',
        activeMoveExplanation: {
          ply: ply.ply,
          text: result.fullText,
          isFallback: result.isFallback,
          validationFen: ply.fenBefore,
        },
      });

      if (!result.isFallback) {
        void setCachedAiExplanation({
          gameId,
          ply: ply.ply,
          skillLevel,
          responseText: result.fullText,
          isFallback: false,
        });
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        set({ isStreaming: false, isThinking: false, activeStreamText: '' });
      }
    }
  },

  summarizeGame: async ({
    gameId,
    whiteName,
    blackName,
    result,
    whiteAccuracy,
    blackAccuracy,
    opening,
    plies,
  }) => {
    coachAbortController?.abort();
    const controller = new AbortController();
    coachAbortController = controller;

    const { skillLevel } = useSettingsStore.getState();
    const cached = await getCachedAiExplanation(gameId, 0, skillLevel);
    if (controller.signal.aborted) return;

    if (cached) {
      set({ gameSummaryText: cached.responseText, isStreaming: false });
      return;
    }

    const turningPoints = [...plies]
      .sort((a, b) => b.winProbLoss - a.winProbLoss)
      .slice(0, 4)
      .map(
        (p) =>
          `${p.moveNumber}${p.side === 'w' ? '.' : '...'} ${p.san} (${p.classification}, ${Math.round(p.centipawnLoss)} cp loss, best: ${p.bestMoveSan})`
      );

    const summaryPrompt = `Summarize this chess game in 4-5 concise sentences (opening, key turning points, and 1-2 actionable improvement takeaways):
White: ${whiteName} (${whiteAccuracy?.toFixed(1) ?? '?'}% accuracy)
Black: ${blackName} (${blackAccuracy?.toFixed(1) ?? '?'}% accuracy)
Result: ${result}
Opening: ${opening ? `${opening.eco} ${opening.name}` : 'Unknown'}
Key turning points: ${turningPoints.join('; ')}`;

    set({ isStreaming: true, isThinking: false, activeStreamText: '', gameSummaryText: null });

    try {
      const res = await getOrchestrator().streamWithFallback(
        {
          mode: 'game_summary',
          skillLevel,
          userMessage: summaryPrompt,
        },
        (chunk) => {
          if (controller.signal.aborted) return;
          if (chunk.isThinking) {
            set({ isThinking: true });
            return;
          }
          set((s) => ({
            isThinking: false,
            activeStreamText: s.activeStreamText + chunk.text,
          }));
        },
        controller.signal
      );

      if (controller.signal.aborted) return;

      const finalText = res.isFallback
        ? `Game Summary (${whiteName} ${whiteAccuracy?.toFixed(1) ?? '?'}% vs ${blackName} ${blackAccuracy?.toFixed(1) ?? '?'}%, ${result}). Key moments: ${turningPoints.join(' | ')}.`
        : res.fullText;

      set({
        isStreaming: false,
        isThinking: false,
        activeStreamText: '',
        gameSummaryText: finalText,
      });

      if (!res.isFallback) {
        void setCachedAiExplanation({
          gameId,
          ply: 0,
          skillLevel,
          responseText: finalText,
          isFallback: false,
        });
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        set({ isStreaming: false, isThinking: false, activeStreamText: '' });
      }
    }
  },

  sendChat: async (userMessage, moveContext) => {
    const trimmed = userMessage.trim();
    if (!trimmed) return;

    coachAbortController?.abort();
    const controller = new AbortController();
    coachAbortController = controller;

    const { skillLevel } = useSettingsStore.getState();
    const history = get()
      .messages.slice(-6)
      .map((m) => ({ role: m.role, content: m.content }));

    set((s) => ({
      isStreaming: true,
      isThinking: false,
      activeStreamText: '',
      messages: [...s.messages, { id: `u-${Date.now()}`, role: 'user', content: trimmed }],
    }));

    try {
      const result = await getOrchestrator().streamWithFallback(
        {
          mode: 'chat',
          skillLevel,
          userMessage: trimmed,
          moveContext,
          conversationHistory: history,
        },
        (chunk) => {
          if (controller.signal.aborted) return;
          if (chunk.isThinking) {
            set({ isThinking: true });
            return;
          }
          set((s) => ({
            isThinking: false,
            activeStreamText: s.activeStreamText + chunk.text,
          }));
        },
        controller.signal
      );

      if (controller.signal.aborted) return;

      set((s) => ({
        isStreaming: false,
        isThinking: false,
        activeStreamText: '',
        messages: [
          ...s.messages,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            content: result.fullText,
            isFallback: result.isFallback,
            validationFen: moveContext?.fenBefore ?? null,
          },
        ],
      }));
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        set({ isStreaming: false, isThinking: false, activeStreamText: '' });
      }
    }
  },
}));
