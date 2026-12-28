import { create } from 'zustand';
import { Chess, type Square } from 'chess.js';
import type { GameResult, Side } from '@chesslens/shared-types';
import { saveGame } from '@/database/gameRepository';
import { useBoardStore } from '@/features/chessboard';
import { StockfishWasmAdapter, detectEngineCapabilities } from '@/features/evaluation';
import { getBotConfigForElo } from '../constants';

export type BotMatchStatus = 'setup' | 'playing' | 'finished';

interface PlayBotState {
  status: BotMatchStatus;
  playerSide: Side;
  targetElo: number;
  isBotThinking: boolean;
  result: GameResult | null;
  resultReason: string | null;
  savedGameId: number | null;
  error: string | null;

  setTargetElo: (elo: number) => void;
  startMatch: (sideChoice: Side | 'random', elo: number) => void;
  handlePlayerMove: (from: Square, to: Square, promotion?: 'q' | 'r' | 'b' | 'n') => boolean;
  takeback: () => void;
  resign: () => void;
  resetToSetup: () => void;
}

let botAdapter: StockfishWasmAdapter | null = null;
let activeChess = new Chess();
let botAbortController: AbortController | null = null;

function syncBoardFromMatch(playerSide: Side) {
  const board = useBoardStore.getState();
  board.loadPgn(activeChess.pgn(), {
    orientation: playerSide === 'b' ? 'black' : 'white',
  });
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
  result: GameResult
): Promise<number> {
  const whiteName = playerSide === 'w' ? 'You' : `Stockfish (${targetElo})`;
  const blackName = playerSide === 'b' ? 'You' : `Stockfish (${targetElo})`;
  const pgn = activeChess.pgn();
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
    tags: ['vs-bot'],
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

    if (chosenUci && chosenUci.length >= 4) {
      activeChess.move({
        from: chosenUci.slice(0, 2) as Square,
        to: chosenUci.slice(2, 4) as Square,
        promotion: chosenUci.length > 4 ? (chosenUci[4] as 'q' | 'r' | 'b' | 'n') : undefined,
      });
    }

    syncBoardFromMatch(playerSide);

    const over = resolveGameOver(activeChess);
    if (over) {
      const savedId = await persistFinishedMatch(playerSide, targetElo, over.result);
      set({
        status: 'finished',
        isBotThinking: false,
        result: over.result,
        resultReason: over.reason,
        savedGameId: savedId,
      });
    } else {
      set({ isBotThinking: false });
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
  isBotThinking: false,
  result: null,
  resultReason: null,
  savedGameId: null,
  error: null,

  setTargetElo: (targetElo) => set({ targetElo }),

  startMatch: (sideChoice, elo) => {
    botAbortController?.abort();
    activeChess = new Chess();
    const playerSide: Side =
      sideChoice === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : sideChoice;

    set({
      status: 'playing',
      playerSide,
      targetElo: elo,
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

  handlePlayerMove: (from, to, promotion) => {
    const { status, playerSide, targetElo, isBotThinking } = get();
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
      void persistFinishedMatch(playerSide, targetElo, over.result).then((savedId) => {
        set({
          status: 'finished',
          result: over.result,
          resultReason: over.reason,
          savedGameId: savedId,
        });
      });
      return true;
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
    const { status, playerSide, targetElo } = get();
    if (status !== 'playing') return;
    botAbortController?.abort();
    const result: GameResult = playerSide === 'w' ? '0-1' : '1-0';
    void persistFinishedMatch(playerSide, targetElo, result).then((savedId) => {
      set({
        status: 'finished',
        isBotThinking: false,
        result,
        resultReason: 'Resignation',
        savedGameId: savedId,
      });
    });
  },

  resetToSetup: () => {
    botAbortController?.abort();
    activeChess = new Chess();
    set({
      status: 'setup',
      isBotThinking: false,
      result: null,
      resultReason: null,
      savedGameId: null,
      error: null,
    });
    useBoardStore.getState().resetBoard();
  },
}));
