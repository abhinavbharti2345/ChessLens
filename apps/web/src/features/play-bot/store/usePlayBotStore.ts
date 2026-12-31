import { create } from 'zustand';
import { Chess, type Square } from 'chess.js';
import type { EngineBackend } from '@chesslens/engine-core';
import { STANDARD_START_FEN } from '@chesslens/chess-core';
import type { GameResult, Side } from '@chesslens/shared-types';
import { saveGame } from '@/database/gameRepository';
import { useBoardStore } from '@/features/chessboard';
import { createBotSession, type BotEvent } from '../botSession';
import {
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
  backend: EngineBackend;
  activeBackend: EngineBackend;
  fallbackReason: string | null;
  setBackend: (backend: EngineBackend) => void;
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
    options?: { personality?: BotPersonality; thinkingSpeed?: BotThinkingSpeed; seed?: number;
      observe?: (event: BotEvent) => void; fixedBudget?: boolean }
  ) => void;
  tickClock: (elapsedMs?: number) => void;
  handlePlayerMove: (from: Square, to: Square, promotion?: 'q' | 'r' | 'b' | 'n') => boolean;
  takeback: () => void;
  resign: () => void;
  resetToSetup: () => void;
}

let session: ReturnType<typeof createBotSession> | undefined;
let clockMark = 0;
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
    initialFen: STANDARD_START_FEN,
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

  const thinkStartMs = clockMark;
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

  const match = session!;
  const fen = activeChess.fen();
  const current = () => !controller.signal.aborted && session === match && get().status === 'playing' &&
    activeChess.fen() === fen;
  try {
    const cfg = getBotConfigForElo(targetElo);
    const evalRes = await match.search(fen, {
      depth: cfg.depth,
      multipv: preBudget.inTimeTrouble ? 1 : cfg.multipv,
      movetimeMs: preBudget.engineSearchMs,
      skillLevel: cfg.skillLevel,
      limitStrength: cfg.limitStrength,
      uciElo: cfg.uciElo,
      history: { initialFen: STANDARD_START_FEN, moves: historyVerbose.map(move => move.lan) },
    }, controller.signal);
    if (!current()) return;
    const searchMs = performance.now() - thinkStartMs;
    get().tickClock();
    if (!current()) return;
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

    const matchedVerboseMove = verboseMoves.find(move => move.lan === chosenUci);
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
    if (!matchedVerboseMove) {
      throw new Error('Stockfish returned an illegal move.');
    }
    const delayStart = performance.now();
    const remainingDelayMs = Math.max(0, targetDelayMs - (delayStart - thinkStartMs));
    const clockLimit = botRemainingMs === null ? Infinity : Math.max(0, botRemainingMs - postBudget.executionReserveMs);
    const wait = Math.min(remainingDelayMs, clockLimit);
    if (wait > 0) await waitAbortable(wait, controller.signal);
    if (!current()) return;
    get().tickClock();
    if (!current()) return;
    const now = performance.now();
    const remainingMs = botSideForClock === 'w' ? get().whiteTimeMs : get().blackTimeMs;
    activeChess.move(chosenUci);
    syncBoardFromMatch(playerSide);
    const over = resolveGameOver(activeChess);
    if (over) finish(over.result, over.reason);
    else switchTurn(botSideForClock);
    match.observe?.({ type: 'move', fen, uci: chosenUci, result: evalRes, searchMs,
      delayMs: now - delayStart, elapsedMs: now - thinkStartMs, targetMs: targetDelayMs,
      beforeMs: preBotRemainingMs, remainingMs });
  } catch (err) {
    if (!current()) return;
    get().tickClock();
    if (!current()) return;
    stopMatch();
    set({ status: 'finished', activeClockSide: null, isBotThinking: false, result: '*',
      resultReason: 'Engine unavailable', error: err instanceof Error ? err.message : 'Stockfish move failed.' });
  }
}

function stopMatch() {
  botAbortController?.abort();
  botAbortController = null;
  session?.dispose();
  session = undefined;
}

function finish(result: GameResult, resultReason: string) {
  const { playerSide, targetElo, timeControlId } = usePlayBotStore.getState();
  const game = activeChess;
  stopMatch();
  game.setHeader('Result', result);
  usePlayBotStore.setState({ status: 'finished', isBotThinking: false, activeClockSide: null, result, resultReason });
  void persistFinishedMatch(playerSide, targetElo, timeControlId, result).then(savedGameId => {
    if (activeChess === game) usePlayBotStore.setState({ savedGameId });
  }).catch(error => {
    if (activeChess === game) usePlayBotStore.setState({ error: 'Could not save the finished game.' });
    console.error('Could not save the finished game.', error);
  });
}

function switchTurn(mover: Side) {
  const { whiteTimeMs, blackTimeMs, timeControlId } = usePlayBotStore.getState();
  const { incrementMs, initialMs } = getTimeControlById(timeControlId);
  if (!initialMs) clockMark = performance.now();
  usePlayBotStore.setState({
    isBotThinking: false,
    whiteTimeMs: whiteTimeMs !== null && mover === 'w' ? whiteTimeMs + incrementMs : whiteTimeMs,
    blackTimeMs: blackTimeMs !== null && mover === 'b' ? blackTimeMs + incrementMs : blackTimeMs,
    activeClockSide: initialMs > 0 ? activeChess.turn() : null,
  });
}

export const usePlayBotStore = create<PlayBotState>((set, get) => ({
  status: 'setup',
  backend: 'wasm',
  activeBackend: 'wasm',
  fallbackReason: null,
  setBackend: (backend) => {
    if (get().status === 'setup') set({ backend, activeBackend: backend });
  },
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
    stopMatch();
    activeChess = new Chess();
    matchRng = options?.seed !== undefined ? createSeededRng(options.seed) : Math.random;
    const playerSide: Side =
      sideChoice === 'random' ? (matchRng() < 0.5 ? 'w' : 'b') : sideChoice;
    const tcId = timeControlIdArg ?? get().timeControlId;
    const personality = options?.personality ?? get().personality;
    const thinkingSpeed = options?.thinkingSpeed ?? get().thinkingSpeed;
    const tc = getTimeControlById(tcId);
    const isTimed = tc.initialMs > 0;
    const { backend, resetToSetup } = get();
    session = createBotSession(backend, resetToSetup, event => {
      if (event.type === 'fallback') set({ activeBackend: 'wasm', fallbackReason: event.reason });
      options?.observe?.(event);
    }, options?.fixedBudget);
    clockMark = performance.now();

    set({
      status: 'playing',
      activeBackend: backend,
      fallbackReason: null,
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
    const { status, activeClockSide, whiteTimeMs, blackTimeMs } = get();
    if (status !== 'playing' || !activeClockSide) return;
    const now = performance.now();
    const elapsed = elapsedMs ?? now - clockMark;
    if (!Number.isFinite(elapsed) || elapsed <= 0) return;
    clockMark = now;
    const white = activeClockSide === 'w';
    const remaining = Math.max(0, (white ? whiteTimeMs! : blackTimeMs!) - elapsed);
    set(white ? { whiteTimeMs: remaining } : { blackTimeMs: remaining });
    if (remaining === 0) finish(white ? '0-1' : '1-0', white ? 'White ran out of time' : 'Black ran out of time');
  },

  handlePlayerMove: (from, to, promotion) => {
    const { playerSide, status, isBotThinking } = get();
    if (status !== 'playing' || isBotThinking || activeChess.turn() !== playerSide) return false;
    get().tickClock();
    if (get().status !== 'playing') return false;
    try {
      activeChess.move({ from, to, promotion });
    } catch {
      return false;
    }
    syncBoardFromMatch(playerSide);
    const over = resolveGameOver(activeChess);
    if (over) finish(over.result, over.reason);
    else {
      switchTurn(playerSide);
      void triggerBotMove(get, set);
    }
    return true;
  },

  takeback: () => {
    const { status, playerSide, timeControlId } = get();
    if (status !== 'playing' || !activeChess.history().length) return;
    get().tickClock();
    if (get().status !== 'playing') return;
    const thinking = get().isBotThinking;
    botAbortController?.abort();
    const undone = [activeChess.undo()];
    if (activeChess.turn() !== playerSide && activeChess.history().length) undone.push(activeChess.undo());
    const { incrementMs, initialMs } = getTimeControlById(timeControlId);
    const { whiteTimeMs, blackTimeMs } = get();
    const undoIncrement = (side: Side, time: number | null) => time === null ? null :
      Math.max(0, time - incrementMs * undone.filter(move => move?.color === side).length);
    set({ isBotThinking: false, whiteTimeMs: undoIncrement('w', whiteTimeMs),
      blackTimeMs: undoIncrement('b', blackTimeMs), activeClockSide: initialMs ? activeChess.turn() : null });
    if (thinking) session?.cancelSearch();
    clockMark = performance.now();
    syncBoardFromMatch(playerSide);
    if (activeChess.turn() !== playerSide) void triggerBotMove(get, set);
  },

  resign: () => {
    if (get().status !== 'playing') return;
    get().tickClock();
    if (get().status === 'playing') finish(get().playerSide === 'w' ? '0-1' : '1-0', 'Resignation');
  },

  resetToSetup: () => {
    stopMatch();
    activeChess = new Chess();
    set({
      status: 'setup',
      activeBackend: get().backend,
      fallbackReason: null,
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
