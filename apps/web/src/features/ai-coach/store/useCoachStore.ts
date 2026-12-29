import { create } from 'zustand';
import { Chess } from 'chess.js';
import { analyzePly } from '@chesslens/analysis-core';
import type { ParsedMove } from '@chesslens/chess-core';
import type {
  AIHealthStatus,
  AnalyzedPly,
  CoachMoveContext,
  EngineScore,
  EvalResult,
  MoveClassification,
  PrincipalVariation,
} from '@chesslens/shared-types';
import {
  getCachedAiExplanation,
  setCachedAiExplanation,
} from '@/database/aiCacheRepository';
import { useBoardStore } from '@/features/chessboard';
import { useSettingsStore } from '@/stores/useSettingsStore';
import {
  describePlayedMove,
  formatCoachEvalText,
  formatContinuationType,
  formatNumberedSanLine,
} from '../services/coachContextLabels';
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

export interface ActiveWhatIfExplanation {
  fenAfter: string;
  fenBefore: string;
  moveNumber: number;
  side: 'w' | 'b';
  san: string;
  classification: MoveClassification;
  evalBefore: EngineScore;
  evalAfter: EngineScore;
  refutationPvSan: string[];
  text: string;
  isFallback: boolean;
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
  bestLine?: string[];
  opening?: { eco: string; name: string } | null;
}): CoachMoveContext {
  const { ply, recentHistorySan, principalVariations, bestLine, opening } = params;
  const movingSide = ply.side === 'w' ? 'White' : 'Black';
  const opponentSide = ply.side === 'w' ? 'Black' : 'White';
  const afterSide = ply.side === 'w' ? 'b' : 'w';
  const afterMoveNumber = ply.side === 'w' ? ply.moveNumber : ply.moveNumber + 1;

  const resolvedBestLine =
    bestLine && bestLine.length > 0
      ? bestLine.slice(0, 6)
      : ply.bestLineSan && ply.bestLineSan.length > 0
        ? ply.bestLineSan.slice(0, 6)
        : ply.bestMoveSan
          ? [ply.bestMoveSan]
          : [];

  const played = describePlayedMove(ply.san, ply.moveNumber, ply.side);

  return {
    fenBefore: ply.fenBefore,
    fenAfter: ply.fenAfter,
    ply: ply.ply,
    moveNumber: ply.moveNumber,
    sideToMove: ply.side,
    movingSide,
    opponentSide,
    playerMoveSan: ply.san,
    playerMoveUci: ply.uci,
    playedMoveSummary: played.summary,
    isCapture: played.isCapture,
    isCheck: played.isCheck,
    bestMoveSan: ply.bestMoveSan,
    bestMoveUci: ply.bestMoveUci,
    bestLine: resolvedBestLine,
    bestLineNumbered: formatNumberedSanLine(resolvedBestLine, ply.moveNumber, ply.side),
    classification: ply.classification,
    evalBefore: ply.evalBefore,
    evalAfter: ply.evalAfter,
    evalBeforeText: formatCoachEvalText(ply.evalBefore),
    evalAfterText: formatCoachEvalText(ply.evalAfter),
    winProbBefore: ply.winProbBefore,
    winProbAfter: ply.winProbAfter,
    winChanceSummary: `${movingSide}'s win chance: ${ply.winProbBefore.toFixed(1)}% -> ${ply.winProbAfter.toFixed(1)}%`,
    centipawnLoss: Math.round(ply.centipawnLoss),
    winProbLoss: Number(ply.winProbLoss.toFixed(1)),
    principalVariations: principalVariations.slice(0, 3).map((pv) => {
      const pvMoves = pv.pvSan.slice(0, 6);
      return {
        multipv: pv.multipv,
        score: pv.score,
        scoreText: formatCoachEvalText(pv.score),
        continuationType: formatContinuationType(pv.score),
        pvSan: pvMoves,
        pvNumbered: formatNumberedSanLine(pvMoves, afterMoveNumber, afterSide),
      };
    }),
    tacticalPatterns: ply.tacticalPatterns,
    openingName: opening?.name,
    ecoCode: opening?.eco,
    recentMoveHistorySan: recentHistorySan,
  };
}

export interface ActiveHintExplanation {
  fen: string;
  text: string;
  isFallback: boolean;
}

interface CoachState {
  messages: ChatMessage[];
  activeMoveExplanation: ActiveMoveExplanation | null;
  activeWhatIfExplanation: ActiveWhatIfExplanation | null;
  activeHintExplanation: ActiveHintExplanation | null;
  hintLevel: 0 | 1 | 2 | 3 | 4;
  hintFen: string | null;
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
  explainWhatIfMove: (params: {
    move: ParsedMove;
    evalBefore: EvalResult;
    evalAfter: EvalResult;
    recentHistorySan?: string[];
    opening?: { eco: string; name: string } | null;
    isStillCurrent?: () => boolean;
  }) => Promise<void>;
  clearWhatIfExplanation: () => void;
  setHintLevel: (level: 0 | 1 | 2 | 3 | 4, fen: string | null) => void;
  resetHint: () => void;
  explainHintMove: (params: {
    fen: string;
    evalResult: EvalResult;
    opening?: { eco: string; name: string } | null;
    isStillCurrent?: () => boolean;
  }) => Promise<void>;
  summarizeGame: (params: {
    gameId: number;
    whiteName: string;
    blackName: string;
    userSide?: 'w' | 'b' | null;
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
  activeWhatIfExplanation: null,
  activeHintExplanation: null,
  hintLevel: 0,
  hintFen: null,
  gameSummaryText: null,
  autoExplainKeyMoments: false,
  isStreaming: false,
  isThinking: false,
  healthStatus: null,
  activeStreamText: '',

  setAutoExplainKeyMoments: (autoExplainKeyMoments) => set({ autoExplainKeyMoments }),

  clearWhatIfExplanation: () => set({ activeWhatIfExplanation: null }),

  setHintLevel: (hintLevel, hintFen) =>
    set({
      hintLevel,
      hintFen,
      activeHintExplanation: hintLevel < 4 ? null : undefined,
    }),

  resetHint: () =>
    set({
      hintLevel: 0,
      hintFen: null,
      activeHintExplanation: null,
    }),

  clearMessages: () =>
    set({
      messages: [],
      activeMoveExplanation: null,
      activeWhatIfExplanation: null,
      activeHintExplanation: null,
      hintLevel: 0,
      hintFen: null,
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
          userMessage: 'Explain this move and its key consequences.',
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


  explainWhatIfMove: async ({
    move,
    evalBefore,
    evalAfter,
    recentHistorySan = [],
    opening,
    isStillCurrent,
  }) => {
    if (!move.fenBefore || !move.fenAfter || move.fenBefore === move.fenAfter) {
      return;
    }

    coachAbortController?.abort();
    const controller = new AbortController();
    coachAbortController = controller;

    const checkCurrent =
      isStillCurrent ?? (() => useBoardStore.getState().getCurrentFen() === move.fenAfter);

    if (!checkCurrent()) return;

    let legalMoveCount = 20;
    try {
      legalMoveCount = new Chess(move.fenBefore).moves().length;
    } catch {
      return;
    }

    const analyzed = analyzePly({
      move,
      evalBefore,
      evalAfter,
      isBook: false,
      legalMoveCount,
    });

    const refutationPvSan = evalAfter.lines[0]?.pvSan.slice(0, 6) ?? [];
    const moveContext = buildCoachMoveContext({
      ply: analyzed,
      recentHistorySan,
      principalVariations: evalAfter.lines,
      bestLine: evalBefore.lines[0]?.pvSan.slice(0, 6),
      opening,
    });

    const { skillLevel } = useSettingsStore.getState();

    set({
      isStreaming: true,
      isThinking: false,
      activeStreamText: '',
      activeWhatIfExplanation: null,
    });

    try {
      const result = await getOrchestrator().streamWithFallback(
        {
          mode: 'what_if',
          skillLevel,
          userMessage:
            'Evaluate this alternative move and explain the main continuation or refutation.',
          moveContext,
        },
        (chunk) => {
          if (controller.signal.aborted || !checkCurrent()) return;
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

      if (controller.signal.aborted || !checkCurrent()) {
        set({ isStreaming: false, isThinking: false, activeStreamText: '' });
        return;
      }

      set({
        isStreaming: false,
        isThinking: false,
        activeStreamText: '',
        activeWhatIfExplanation: {
          fenAfter: move.fenAfter,
          fenBefore: move.fenBefore,
          moveNumber: move.moveNumber,
          side: move.side,
          san: move.san,
          classification: analyzed.classification,
          evalBefore: analyzed.evalBefore,
          evalAfter: analyzed.evalAfter,
          refutationPvSan,
          text: result.fullText,
          isFallback: result.isFallback,
        },
      });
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
    userSide,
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
      .map((p) => {
        const colorLabel = p.side === 'w' ? 'White' : 'Black';
        return `Move ${p.moveNumber} (${colorLabel}) ${p.san} (${p.classification}, ${Math.round(p.centipawnLoss)} cp loss, best: ${p.bestMoveSan})`;
      });

    const targetPlayer =
      userSide === 'w'
        ? `${whiteName} (White)`
        : userSide === 'b'
          ? `${blackName} (Black)`
          : 'both players';

    const summaryPrompt = `Summarize this chess game in 4-5 concise sentences (opening, key turning points, and 1-2 actionable improvement takeaways for ${targetPlayer}):
White: ${whiteName} (${whiteAccuracy?.toFixed(1) ?? '?'}% accuracy)
Black: ${blackName} (${blackAccuracy?.toFixed(1) ?? '?'}% accuracy)
Target player for takeaways: ${targetPlayer}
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

  explainHintMove: async ({ fen, evalResult, opening, isStillCurrent }) => {
    if (!evalResult.bestMoveUci || evalResult.lines.length === 0) return;

    coachAbortController?.abort();
    const controller = new AbortController();
    coachAbortController = controller;

    const checkCurrent =
      isStillCurrent ?? (() => useBoardStore.getState().getCurrentFen() === fen);
    if (!checkCurrent()) return;

    let chess: Chess;
    try {
      chess = new Chess(fen);
    } catch {
      return;
    }

    const legalMoveCount = chess.moves().length;
    const side = chess.turn();
    const moveNumber = Number(fen.split(' ')[5]) || 1;
    const uci = evalResult.bestMoveUci;
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = (uci[4] as 'q' | 'r' | 'b' | 'n' | undefined) ?? undefined;

    let executed;
    try {
      executed = chess.move({ from, to, promotion });
    } catch {
      return;
    }
    if (!executed) return;

    const parsedMove: ParsedMove = {
      ply: moveNumber * 2 - (side === 'w' ? 1 : 0),
      moveNumber,
      side,
      san: executed.san,
      uci,
      from: executed.from,
      to: executed.to,
      promotion: executed.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
      fenBefore: fen,
      fenAfter: chess.fen(),
      isCapture: executed.captured !== undefined,
      isCheck: executed.san.includes('+') || executed.san.includes('#'),
    };

    const analyzed = analyzePly({
      move: parsedMove,
      evalBefore: evalResult,
      evalAfter: evalResult,
      isBook: false,
      legalMoveCount,
    });

    const moveContext = buildCoachMoveContext({
      ply: analyzed,
      recentHistorySan: [],
      principalVariations: evalResult.lines,
      bestLine: evalResult.lines[0]?.pvSan.slice(0, 6),
      opening,
    });

    const { skillLevel } = useSettingsStore.getState();

    set({
      isStreaming: true,
      isThinking: false,
      activeStreamText: '',
      activeHintExplanation: null,
    });

    try {
      const result = await getOrchestrator().streamWithFallback(
        {
          mode: 'explain_move',
          skillLevel,
          userMessage: 'Explain why this best move works and its main continuation.',
          moveContext,
        },
        (chunk) => {
          if (controller.signal.aborted || !checkCurrent()) return;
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

      if (controller.signal.aborted || !checkCurrent()) {
        set({ isStreaming: false, isThinking: false, activeStreamText: '' });
        return;
      }

      set({
        isStreaming: false,
        isThinking: false,
        activeStreamText: '',
        activeHintExplanation: {
          fen,
          text: result.fullText,
          isFallback: result.isFallback,
        },
      });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        set({ isStreaming: false, isThinking: false, activeStreamText: '' });
      }
    }
  },
}));
