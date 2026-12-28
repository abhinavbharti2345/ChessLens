import { create } from 'zustand';
import { Chess, type Square } from 'chess.js';
import type { GameResult, Side } from '@chesslens/shared-types';
import { saveGame } from '@/database/gameRepository';
import { useBoardStore } from '@/features/chessboard';
import { StockfishWasmAdapter, detectEngineCapabilities } from '@/features/evaluation';
import {
  computeBotThinkDelayMs,
  getBotConfigForElo,
  getTimeControlById,
  type BotTimeControlId,
} from '../constants';

export type BotMatchStatus = 'setup' | 'playing' | 'finished';

interface PlayBotState {
  status: BotMatchStatus;
  playerSide: Side;
  targetElo: number;
  timeControlId: BotTimeControlId;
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
  startMatch: (sideChoice: Side | 'random', elo: number, timeControlId?: BotTimeControlId) => void;
  tickClock: (elapsedMs: number) => void;
  handlePlayerMove: (from: Square, to: Square, promotion?: 'q' | 'r' | 'b' | 'n') => boolean;
  takeback: () => void;
  resign: () => void;
  resetToSetup: () => void;
}

let botAdapter: StockfishWasmAdapter | null = null;
let activeChess = new Chess();
let botAbortController: AbortController | null = null;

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
  const plyBeforeMove = activeChess.history().length;
  const verboseMoves = activeChess.moves({ verbose: true });
  const inCheckBeforeMove = activeChess.inCheck();

  try {
    const caps = detectEngineCapabilities();
    const variant = caps.activeVariant === 'wasm-mt' ? 'wasm-mt' : 'wasm-st';
    if (!botAdapter) {
      botAdapter = new StockfishWasmAdapter(variant, 'lite');
      await botAdapter.init();
    }
    if (controller.signal.aborted || get().status !== 'playing') return;

    const cfg = getBotConfigForElo(targetElo);
    const evalRes = await botAdapter.analyzePosition(
      activeChess.fen(),
      {
        depth: cfg.depth,
        multipv: cfg.multipv,
        threads: variant === 'wasm-mt' ? caps.recommendedThreads : 1,
        hashMb: 32,
        skillLevel: cfg.skillLevel,
        limitStrength: cfg.limitStrength,
        uciElo: cfg.uciElo,
      },
      undefined,
      controller.signal
    );

    if (controller.signal.aborted || get().status !== 'playing') return;

    // Pick move (with light human-like randomness on beginner levels)
    let chosenUci = evalRes.bestMoveUci;
    if (cfg.humanizeTopN > 1 && evalRes.lines.length > 1) {
      const topScore = evalRes.lines[0]?.score;
      const isForcedMate = topScore?.type === 'mate' && topScore.value > 0;
      if (!isForcedMate) {
        const pool = evalRes.lines.slice(0, cfg.humanizeTopN);
        const r = Math.random();
        const idx = r < 0.6 ? 0 : r < 0.88 ? Math.min(1, pool.length - 1) : pool.length - 1;
        chosenUci = pool[idx]?.pvUci[0] ?? chosenUci;
      }
    }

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

    const botSideForClock: Side = playerSide === 'w' ? 'b' : 'w';
    const currentState = get();
    const botRemainingMs =
      botSideForClock === 'w' ? currentState.whiteTimeMs : currentState.blackTimeMs;
    const targetDelayMs = computeBotThinkDelayMs({
      elo: targetElo,
      ply: plyBeforeMove,
      legalMoveCount: verboseMoves.length,
      inCheck: inCheckBeforeMove,
      isCaptureOrCheck,
      timeControlId: currentState.timeControlId,
      botRemainingMs,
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
  }
}

export const usePlayBotStore = create<PlayBotState>((set, get) => ({
  status: 'setup',
  playerSide: 'w',
  targetElo: 1400,
  timeControlId: 'untimed',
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

  startMatch: (sideChoice, elo, timeControlIdArg) => {
    botAbortController?.abort();
    activeChess = new Chess();
    const playerSide: Side =
      sideChoice === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : sideChoice;
    const tcId = timeControlIdArg ?? get().timeControlId;
    const tc = getTimeControlById(tcId);
    const isTimed = tc.initialMs > 0;

    set({
      status: 'playing',
      playerSide,
      targetElo: elo,
      timeControlId: tcId,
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
