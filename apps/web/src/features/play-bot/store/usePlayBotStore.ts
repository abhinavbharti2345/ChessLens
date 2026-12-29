import { create } from 'zustand';
import { Chess, type Square } from 'chess.js';
import { computeEngineResourcePlan, engineResourceCoordinator } from '@chesslens/engine-core';
import type { GameResult, Side } from '@chesslens/shared-types';
import { saveGame } from '@/database/gameRepository';
import { useBoardStore } from '@/features/chessboard';
import { StockfishWasmAdapter, detectEngineCapabilities } from '@/features/evaluation';
import { useSettingsStore } from '@/stores/useSettingsStore';
import {
  BOT_TIME_CONTROLS,
  computeBotThinkDelayMs,
  getBotConfigForElo,
  getTimeControlById,
  type BotThinkingSpeed,
  type BotTimeControlId,
} from '../constants';
import { allocateBotClockBudget } from '../clockBudget';
import { analyzeBotPositionComplexity, detectGamePhase } from '../complexity';
import { selectBotCandidateMove, type BotPersonality } from '../candidateSelection';
import { createSeededRng } from '../rng';

export type BotMatchStatus = 'setup' | 'playing' | 'finished';

interface PlayBotState {
  status: BotMatchStatus;
  playerSide: Side;
  targetElo: number;
  timeControlId: BotTimeControlId;
  personality: BotPersonality;
  thinkingSpeed: BotThinkingSpeed;
  whiteTimeMs: number | null;
  blackTimeMs: number | null;
  activeClockSide: Side | null;
  isBotThinking: boolean;
  result: GameResult | null;
  resultReason: string | null;
  savedGameId: number | null;
  error: string | null;

  setTargetElo: (elo: number) => void;
  setTimeControl: (id: BotTimeControlId) => void;
  setPersonality: (personality: BotPersonality) => void;
  setThinkingSpeed: (speed: BotThinkingSpeed) => void;
  startMatch: (
    sideChoice: Side | 'random',
    elo: number,
    timeControlId?: BotTimeControlId,
    options?: { personality?: BotPersonality; thinkingSpeed?: BotThinkingSpeed; seed?: number }
  ) => void;
  tickClock: (elapsedMs: number) => void;
  handlePlayerMove: (from: Square, to: Square, promotion?: 'q' | 'r' | 'b' | 'n') => boolean;
  takeback: () => void;
  resign: () => void;
  resetToSetup: () => void;
}

let botAdapter: StockfishWasmAdapter | null = null;
let activeChess = new Chess();
let botAbortController: AbortController | null = null;
let matchRng: () => number = Math.random;

function waitAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function syncBoardFromMatch(playerSide: Side) {
  const board = useBoardStore.getState();
  board.loadPgn(activeChess.pgn(), {
    orientation: playerSide === 'b' ? 'black' : 'white',
  });
  board.lastMove();
  board.setArrows([]);
}

function resolveGameOver(chess: Chess): { result: GameResult; reason: string } | null {
  if (!chess.isGameOver()) return null;
  if (chess.isCheckmate()) {
    const winner = chess.turn() === 'w' ? '0-1' : '1-0';
    return { result: winner, reason: 'Checkmate' };
  }
  if (chess.isStalemate()) return { result: '1/2-1/2', reason: 'Stalemate' };
  if (chess.isThreefoldRepetition()) return { result: '1/2-1/2', reason: 'Threefold repetition' };
  if (chess.isInsufficientMaterial()) return { result: '1/2-1/2', reason: 'Insufficient material' };
  return { result: '1/2-1/2', reason: 'Draw' };
}

async function persistFinishedMatch(
  playerSide: Side,
  targetElo: number,
  timeControlId: BotTimeControlId,
  result: GameResult
): Promise<number> {
  const whiteName = playerSide === 'w' ? 'You' : `Stockfish (${targetElo})`;
  const blackName = playerSide === 'b' ? 'You' : `Stockfish (${targetElo})`;
  const tc = getTimeControlById(timeControlId);
  if (tc.pgnTimeControl !== '-') {
    activeChess.setHeader('TimeControl', tc.pgnTimeControl);
  }
  const pgn = activeChess.pgn();
  const tags = tc.category === 'untimed' ? ['vs-bot'] : ['vs-bot', tc.category];
  return saveGame({
    source: 'manual',
    whiteName,
    blackName,
    whiteElo: playerSide === 'w' ? undefined : targetElo,
    blackElo: playerSide === 'b' ? undefined : targetElo,
    result,
    playedAt: Date.now(),
    importedAt: Date.now(),
    pgn,
    initialFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    userSide: playerSide,
    tags,
  });
}

async function triggerBotMove(get: () => PlayBotState, set: (partial: Partial<PlayBotState>) => void) {
  if (get().status !== 'playing') return;
  const { playerSide, targetElo } = get();
  if (activeChess.turn() === playerSide) return;

  botAbortController?.abort();
  const controller = new AbortController();
  botAbortController = controller;

  set({ isBotThinking: true, error: null });

  const thinkStartMs = Date.now();
  const historyVerbose = activeChess.history({ verbose: true });
  const plyBeforeMove = historyVerbose.length;
  const lastOpponentMove = historyVerbose.length > 0 ? historyVerbose[historyVerbose.length - 1]! : null;
  const verboseMoves = activeChess.moves({ verbose: true });
  const inCheckBeforeMove = activeChess.inCheck();

  const botSideForClock: Side = playerSide === 'w' ? 'b' : 'w';
  const preState = get();
  const preBotRemainingMs =
    botSideForClock === 'w' ? preState.whiteTimeMs : preState.blackTimeMs;
  const preTc = getTimeControlById(preState.timeControlId);
  const prePhase = detectGamePhase(activeChess, plyBeforeMove);
  const preBudget = allocateBotClockBudget({
    remainingMs: preBotRemainingMs,
    incrementMs: preTc.incrementMs,
    timeControlId: preState.timeControlId,
    ply: plyBeforeMove,
    gamePhase: prePhase,
    situation: verboseMoves.length <= 1 ? 'forced' : inCheckBeforeMove ? 'tactical' : 'quiet',
    complexityScore: inCheckBeforeMove ? 0.6 : 0.35,
  });

  const caps = detectEngineCapabilities();
  const { powerMode } = useSettingsStore.getState();
  const resourcePlan = computeEngineResourcePlan({
    mode: powerMode,
    taskType: 'play-bot',
    hardwareConcurrency: caps.hardwareConcurrency,
    deviceMemoryGB: caps.deviceMemoryGB,
    crossOriginIsolated: caps.crossOriginIsolated,
    engineVariant: 'lite',
  });
  const coordinatorToken = engineResourceCoordinator.acquire('play-bot', resourcePlan, () => {
    controller.abort();
  });

  try {
    const variant = caps.activeVariant === 'wasm-mt' ? 'wasm-mt' : 'wasm-st';
    if (!botAdapter) {
      botAdapter = new StockfishWasmAdapter(variant, 'lite');
      await botAdapter.init();
    }
    if (controller.signal.aborted || get().status !== 'playing') return;

    const cfg = getBotConfigForElo(targetElo);
    const effectiveMultiPv = preBudget.inTimeTrouble ? 1 : cfg.multipv;
    const evalRes = await botAdapter.analyzePosition(
      activeChess.fen(),
      {
        depth: cfg.depth,
        multipv: effectiveMultiPv,
        movetimeMs: preBudget.engineSearchMs,
        threads: resourcePlan.threadsPerWorker,
        hashMb: resourcePlan.hashMbPerWorker,
        skillLevel: cfg.skillLevel,
        limitStrength: cfg.limitStrength,
        uciElo: cfg.uciElo,
      },
      undefined,
      controller.signal
    );

    if (controller.signal.aborted || get().status !== 'playing') return;

    const currentState = get();
    const complexity = analyzeBotPositionComplexity({
      chess: activeChess,
      lines: evalRes.lines,
      verboseMoves,
      lastOpponentMove,
    });

    const chosenUci =
      selectBotCandidateMove({
        chess: activeChess,
        lines: evalRes.lines,
        bestMoveUci: evalRes.bestMoveUci,
        elo: targetElo,
        personality: currentState.personality,
        humanizeTopN: cfg.humanizeTopN,
        limitStrength: cfg.limitStrength,
        maxDropCp: cfg.maxDropCp,
        candidateWeights: cfg.candidateWeights,
        rng: matchRng,
      }) || evalRes.bestMoveUci;

    const matchedVerboseMove = chosenUci
      ? verboseMoves.find(
          (m) =>
            m.from === chosenUci.slice(0, 2) &&
            m.to === chosenUci.slice(2, 4) &&
            (chosenUci.length <= 4 || m.promotion === chosenUci[4])
        )
      : undefined;
    const isCaptureOrCheck = Boolean(
      matchedVerboseMove &&
        (matchedVerboseMove.captured ||
          matchedVerboseMove.san.includes('+') ||
          matchedVerboseMove.san.includes('#'))
    );

    const botRemainingMs =
      botSideForClock === 'w' ? currentState.whiteTimeMs : currentState.blackTimeMs;
    const postBudget = allocateBotClockBudget({
      remainingMs: botRemainingMs,
      incrementMs: preTc.incrementMs,
      timeControlId: currentState.timeControlId,
      ply: plyBeforeMove,
      gamePhase: complexity.gamePhase,
      situation: complexity.situation,
      complexityScore: complexity.score,
    });

    const targetDelayMs = computeBotThinkDelayMs({
      elo: targetElo,
      ply: plyBeforeMove,
      legalMoveCount: verboseMoves.length,
      inCheck: inCheckBeforeMove,
      isCaptureOrCheck,
      timeControlId: currentState.timeControlId,
      botRemainingMs,
      complexity,
      personality: currentState.personality,
      thinkingSpeed: currentState.thinkingSpeed,
      clockBudgetMs: postBudget.targetBudgetMs,
      randomValue: matchRng(),
      deepThinkRoll: matchRng(),
    });
    const remainingDelayMs = targetDelayMs - (Date.now() - thinkStartMs);
    if (remainingDelayMs > 0) {
      await waitAbortable(remainingDelayMs, controller.signal);
    }

    if (controller.signal.aborted || get().status !== 'playing') return;

    if (chosenUci && chosenUci.length >= 4) {
      activeChess.move({
        from: chosenUci.slice(0, 2) as Square,
        to: chosenUci.slice(2, 4) as Square,
        promotion: chosenUci.length > 4 ? (chosenUci[4] as 'q' | 'r' | 'b' | 'n') : undefined,
      });
    }

    syncBoardFromMatch(playerSide);

    const over = resolveGameOver(activeChess);
    const { timeControlId, whiteTimeMs, blackTimeMs } = get();
    const tc = getTimeControlById(timeControlId);
    const botSide: Side = playerSide === 'w' ? 'b' : 'w';

    if (over) {
      const savedId = await persistFinishedMatch(playerSide, targetElo, timeControlId, over.result);
      set({
        status: 'finished',
        isBotThinking: false,
        activeClockSide: null,
        result: over.result,
        resultReason: over.reason,
        savedGameId: savedId,
      });
    } else {
      const nextWhite =
        whiteTimeMs !== null && botSide === 'w' ? whiteTimeMs + tc.incrementMs : whiteTimeMs;
      const nextBlack =
        blackTimeMs !== null && botSide === 'b' ? blackTimeMs + tc.incrementMs : blackTimeMs;
      set({
        isBotThinking: false,
        whiteTimeMs: nextWhite,
        blackTimeMs: nextBlack,
        activeClockSide: tc.initialMs > 0 ? playerSide : null,
      });
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') return;
    set({
      isBotThinking: false,
      error: err instanceof Error ? err.message : 'Stockfish move failed.',
    });
  } finally {
    engineResourceCoordinator.release('play-bot', coordinatorToken);
  }
}

export const usePlayBotStore = create<PlayBotState>((set, get) => ({
  status: 'setup',
  playerSide: 'w',
  targetElo: 1400,
  timeControlId: 'untimed',
  personality: 'balanced',
  thinkingSpeed: 'human',
  whiteTimeMs: null,
  blackTimeMs: null,
  activeClockSide: null,
  isBotThinking: false,
  result: null,
  resultReason: null,
  savedGameId: null,
  error: null,

  setTargetElo: (targetElo) => set({ targetElo }),
  setTimeControl: (timeControlId) => set({ timeControlId }),
  setPersonality: (personality) => set({ personality }),
  setThinkingSpeed: (thinkingSpeed) => set({ thinkingSpeed }),

  startMatch: (sideChoice, elo, timeControlIdArg, options) => {
    botAbortController?.abort();
    activeChess = new Chess();
    matchRng = options?.seed !== undefined ? createSeededRng(options.seed) : Math.random;
    const playerSide: Side =
      sideChoice === 'random' ? (matchRng() < 0.5 ? 'w' : 'b') : sideChoice;
    const tcId = timeControlIdArg ?? get().timeControlId;
    const personality = options?.personality ?? get().personality;
    const thinkingSpeed = options?.thinkingSpeed ?? get().thinkingSpeed;
    const tc = getTimeControlById(tcId);
    const isTimed = tc.initialMs > 0;

    set({
      status: 'playing',
      playerSide,
      targetElo: elo,
      timeControlId: tcId,
      personality,
      thinkingSpeed,
      whiteTimeMs: isTimed ? tc.initialMs : null,
      blackTimeMs: isTimed ? tc.initialMs : null,
      activeClockSide: isTimed ? 'w' : null,
      isBotThinking: false,
      result: null,
      resultReason: null,
      savedGameId: null,
      error: null,
    });

    syncBoardFromMatch(playerSide);

    if (playerSide === 'b') {
      void triggerBotMove(get, set);
    }
  },

  tickClock: (elapsedMs) => {
    const { status, activeClockSide, whiteTimeMs, blackTimeMs, playerSide, targetElo, timeControlId } =
      get();
    if (status !== 'playing' || !activeClockSide || elapsedMs <= 0) return;

    if (activeClockSide === 'w' && whiteTimeMs !== null) {
      const next = Math.max(0, whiteTimeMs - elapsedMs);
      if (next <= 0) {
        botAbortController?.abort();
        set({
          status: 'finished',
          isBotThinking: false,
          whiteTimeMs: 0,
          activeClockSide: null,
          result: '0-1',
          resultReason: 'White ran out of time',
        });
        void persistFinishedMatch(playerSide, targetElo, timeControlId, '0-1').then((savedId) => {
          set({ savedGameId: savedId });
        });
      } else {
        set({ whiteTimeMs: next });
      }
      return;
    }

    if (activeClockSide === 'b' && blackTimeMs !== null) {
      const next = Math.max(0, blackTimeMs - elapsedMs);
      if (next <= 0) {
        botAbortController?.abort();
        set({
          status: 'finished',
          isBotThinking: false,
          blackTimeMs: 0,
          activeClockSide: null,
          result: '1-0',
          resultReason: 'Black ran out of time',
        });
        void persistFinishedMatch(playerSide, targetElo, timeControlId, '1-0').then((savedId) => {
          set({ savedGameId: savedId });
        });
      } else {
        set({ blackTimeMs: next });
      }
    }
  },

  handlePlayerMove: (from, to, promotion) => {
    const {
      status,
      playerSide,
      targetElo,
      timeControlId,
      whiteTimeMs,
      blackTimeMs,
      isBotThinking,
    } = get();
    if (status !== 'playing' || isBotThinking) return false;
    if (activeChess.turn() !== playerSide) return false;

    try {
      const move = activeChess.move({ from, to, promotion });
      if (!move) return false;
    } catch {
      return false;
    }

    syncBoardFromMatch(playerSide);

    const over = resolveGameOver(activeChess);
    if (over) {
      set({
        status: 'finished',
        activeClockSide: null,
        result: over.result,
        resultReason: over.reason,
      });
      void persistFinishedMatch(playerSide, targetElo, timeControlId, over.result).then(
        (savedId) => {
          set({ savedGameId: savedId });
        }
      );
      return true;
    }

    const tc = getTimeControlById(timeControlId);
    if (tc.initialMs > 0) {
      const nextWhite =
        whiteTimeMs !== null && playerSide === 'w' ? whiteTimeMs + tc.incrementMs : whiteTimeMs;
      const nextBlack =
        blackTimeMs !== null && playerSide === 'b' ? blackTimeMs + tc.incrementMs : blackTimeMs;
      set({
        whiteTimeMs: nextWhite,
        blackTimeMs: nextBlack,
        activeClockSide: playerSide === 'w' ? 'b' : 'w',
      });
    }

    void triggerBotMove(get, set);
    return true;
  },

  takeback: () => {
    const { status, playerSide } = get();
    if (status !== 'playing') return;
    botAbortController?.abort();

    // Undo bot reply + player's last move (or just player's move if bot is thinking)
    if (activeChess.turn() === playerSide) {
      activeChess.undo();
      activeChess.undo();
    } else {
      activeChess.undo();
    }
    set({ isBotThinking: false });
    syncBoardFromMatch(playerSide);
  },

  resign: () => {
    const { status, playerSide, targetElo, timeControlId } = get();
    if (status !== 'playing') return;
    botAbortController?.abort();
    const result: GameResult = playerSide === 'w' ? '0-1' : '1-0';
    set({
      status: 'finished',
      isBotThinking: false,
      activeClockSide: null,
      result,
      resultReason: 'Resignation',
    });
    void persistFinishedMatch(playerSide, targetElo, timeControlId, result).then((savedId) => {
      set({ savedGameId: savedId });
    });
  },

  resetToSetup: () => {
    botAbortController?.abort();
    activeChess = new Chess();
    set({
      status: 'setup',
      whiteTimeMs: null,
      blackTimeMs: null,
      activeClockSide: null,
      isBotThinking: false,
      result: null,
      resultReason: null,
      savedGameId: null,
      error: null,
    });
    useBoardStore.getState().resetBoard();
  },
}));
