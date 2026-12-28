import { create } from 'zustand';
import type { Square } from 'chess.js';
import {
  STANDARD_START_FEN,
  executeMove,
  parsePgnGame,
  type ParsedMove,
} from '@chesslens/chess-core';
import type { BoardArrow, VariationBranch } from '../types';

interface BoardState {
  gameId: number | null;
  initialFen: string;
  mainlineMoves: ParsedMove[];
  currentPly: number;
  variation: VariationBranch | null;
  orientation: 'white' | 'black';
  selectedSquare: Square | null;
  isAutoPlaying: boolean;
  arrows: BoardArrow[];

  loadPgn: (pgn: string, opts?: { gameId?: number; orientation?: 'white' | 'black' }) => void;
  loadFen: (fen: string) => void;
  resetBoard: () => void;
  goToPly: (ply: number) => void;
  nextMove: () => void;
  prevMove: () => void;
  firstMove: () => void;
  lastMove: () => void;
  flipBoard: () => void;
  setSelectedSquare: (sq: Square | null) => void;
  setAutoPlaying: (playing: boolean) => void;
  setArrows: (arrows: BoardArrow[]) => void;
  playUserMove: (from: Square, to: Square, promotion?: 'q' | 'r' | 'b' | 'n') => boolean;
  exitVariation: () => void;
  getCurrentFen: () => string;
  getLastMoveSquares: () => { from: Square; to: Square } | null;
}

function getMainlineFenAtPly(initialFen: string, moves: ParsedMove[], ply: number): string {
  if (ply <= 0 || moves.length === 0) return initialFen;
  const clamped = Math.min(ply, moves.length);
  return moves[clamped - 1]?.fenAfter ?? initialFen;
}

export const useBoardStore = create<BoardState>((set, get) => ({
  gameId: null,
  initialFen: STANDARD_START_FEN,
  mainlineMoves: [],
  currentPly: 0,
  variation: null,
  orientation: 'white',
  selectedSquare: null,
  isAutoPlaying: false,
  arrows: [],

  loadPgn: (pgn, opts) => {
    const parsed = parsePgnGame(pgn);
    set({
      gameId: opts?.gameId ?? null,
      initialFen: parsed.initialFen,
      mainlineMoves: parsed.moves,
      currentPly: 0,
      variation: null,
      orientation: opts?.orientation ?? 'white',
      selectedSquare: null,
      isAutoPlaying: false,
    });
  },

  loadFen: (fen) => {
    set({
      gameId: null,
      initialFen: fen,
      mainlineMoves: [],
      currentPly: 0,
      variation: null,
      selectedSquare: null,
      isAutoPlaying: false,
    });
  },

  resetBoard: () => {
    set({
      gameId: null,
      initialFen: STANDARD_START_FEN,
      mainlineMoves: [],
      currentPly: 0,
      variation: null,
      selectedSquare: null,
      isAutoPlaying: false,
      arrows: [],
    });
  },

  goToPly: (ply) => {
    const { mainlineMoves } = get();
    const clamped = Math.max(0, Math.min(ply, mainlineMoves.length));
    set({ currentPly: clamped, variation: null, selectedSquare: null });
  },

  nextMove: () => {
    const { variation, currentPly, mainlineMoves } = get();
    if (variation) {
      if (variation.cursorIndex < variation.moves.length - 1) {
        set({
          variation: { ...variation, cursorIndex: variation.cursorIndex + 1 },
          selectedSquare: null,
        });
      }
      return;
    }
    if (currentPly < mainlineMoves.length) {
      set({ currentPly: currentPly + 1, selectedSquare: null });
    } else {
      set({ isAutoPlaying: false });
    }
  },

  prevMove: () => {
    const { variation, currentPly } = get();
    if (variation) {
      if (variation.cursorIndex > 0) {
        set({
          variation: { ...variation, cursorIndex: variation.cursorIndex - 1 },
          selectedSquare: null,
        });
      } else {
        set({ variation: null, selectedSquare: null });
      }
      return;
    }
    if (currentPly > 0) {
      set({ currentPly: currentPly - 1, selectedSquare: null });
    }
  },

  firstMove: () => set({ currentPly: 0, variation: null, selectedSquare: null, isAutoPlaying: false }),

  lastMove: () => {
    const { mainlineMoves } = get();
    set({
      currentPly: mainlineMoves.length,
      variation: null,
      selectedSquare: null,
      isAutoPlaying: false,
    });
  },

  flipBoard: () =>
    set((s) => ({ orientation: s.orientation === 'white' ? 'black' : 'white' })),

  setSelectedSquare: (selectedSquare) => set({ selectedSquare }),
  setAutoPlaying: (isAutoPlaying) => set({ isAutoPlaying }),
  setArrows: (arrows) => set({ arrows }),

  playUserMove: (from, to, promotion = 'q') => {
    const state = get();
    const currentFen = state.getCurrentFen();
    const executed = executeMove(currentFen, { from, to, promotion });
    if (!executed) return false;

    // If we are on the mainline and the user plays the exact next mainline move, advance mainline
    if (!state.variation && state.currentPly < state.mainlineMoves.length) {
      const nextMain = state.mainlineMoves[state.currentPly];
      if (nextMain && nextMain.uci === executed.uci) {
        set({ currentPly: state.currentPly + 1, selectedSquare: null });
        return true;
      }
    }

    // If at the end of mainline with no moves yet (sandbox mode), append to mainline
    if (!state.variation && state.mainlineMoves.length === 0) {
      const newMove: ParsedMove = {
        ply: 1,
        moveNumber: 1,
        side: currentFen.split(' ')[1] === 'b' ? 'b' : 'w',
        san: executed.san,
        uci: executed.uci,
        from: executed.from,
        to: executed.to,
        promotion: executed.promotion,
        fenBefore: currentFen,
        fenAfter: executed.fen,
        isCapture: executed.isCapture,
        isCheck: executed.isCheck,
      };
      set({ mainlineMoves: [newMove], currentPly: 1, selectedSquare: null });
      return true;
    }

    // Otherwise create or extend exploratory variation branch
    const basePly = state.variation ? state.variation.anchorPly : state.currentPly;
    const prefix = state.variation
      ? state.variation.moves.slice(0, state.variation.cursorIndex + 1)
      : [];
    const totalPly = basePly + prefix.length + 1;
    const newVarMove: ParsedMove = {
      ply: totalPly,
      moveNumber: Math.ceil(totalPly / 2),
      side: currentFen.split(' ')[1] === 'b' ? 'b' : 'w',
      san: executed.san,
      uci: executed.uci,
      from: executed.from,
      to: executed.to,
      promotion: executed.promotion,
      fenBefore: currentFen,
      fenAfter: executed.fen,
      isCapture: executed.isCapture,
      isCheck: executed.isCheck,
    };

    const nextMoves = [...prefix, newVarMove];
    set({
      variation: {
        anchorPly: basePly,
        moves: nextMoves,
        cursorIndex: nextMoves.length - 1,
      },
      selectedSquare: null,
      isAutoPlaying: false,
    });
    return true;
  },

  exitVariation: () => set({ variation: null, selectedSquare: null }),

  getCurrentFen: () => {
    const { variation, initialFen, mainlineMoves, currentPly } = get();
    if (variation && variation.cursorIndex >= 0) {
      return variation.moves[variation.cursorIndex]?.fenAfter ?? initialFen;
    }
    return getMainlineFenAtPly(initialFen, mainlineMoves, currentPly);
  },

  getLastMoveSquares: () => {
    const { variation, mainlineMoves, currentPly } = get();
    if (variation && variation.cursorIndex >= 0) {
      const m = variation.moves[variation.cursorIndex];
      return m ? { from: m.from, to: m.to } : null;
    }
    if (currentPly > 0) {
      const m = mainlineMoves[currentPly - 1];
      return m ? { from: m.from, to: m.to } : null;
    }
    return null;
  },
}));
