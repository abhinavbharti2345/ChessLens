import { Chess, type Square } from 'chess.js';
import type { GameResult, Side } from '@chesslens/shared-types';

export interface ParsedMove {
  ply: number;
  moveNumber: number;
  side: Side;
  san: string;
  uci: string;
  from: Square;
  to: Square;
  promotion?: string;
  fenBefore: string;
  fenAfter: string;
  isCapture: boolean;
  isCheck: boolean;
}

export interface ParsedGame {
  initialFen: string;
  whiteName: string;
  blackName: string;
  whiteElo?: number;
  blackElo?: number;
  result: GameResult;
  event?: string;
  date?: string;
  eco?: string;
  timeControl?: string;
  moves: ParsedMove[];
}

export interface MoveExecutionResult {
  fen: string;
  san: string;
  uci: string;
  from: Square;
  to: Square;
  promotion?: string;
  isCapture: boolean;
  isCheck: boolean;
  isCheckmate: boolean;
  isDraw: boolean;
}

export const STANDARD_START_FEN =
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function isValidFen(fen: string): boolean {
  try {
    new Chess(fen);
    return true;
  } catch {
    return false;
  }
}

export function getHalfmoveClock(fen: string): number {
  const raw = fen.trim().split(/\s+/)[4];
  const parsed = raw ? Number.parseInt(raw, 10) : 0;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

/**
 * Returns true only for automatic FIDE terminal draws (stalemate, insufficient
 * material, 75-move rule, or 5-fold repetition when repetition count is tracked).
 * Does not treat claimable 50-move or 3-fold positions as automatically over.
 */
export function isAutomaticTerminalDraw(
  fenOrChess: string | Chess,
  repetitions = 0
): boolean {
  const chess = typeof fenOrChess === 'string' ? new Chess(fenOrChess) : fenOrChess;
  if (chess.isCheckmate()) return false;
  if (chess.isStalemate() || chess.isInsufficientMaterial()) return true;
  if (getHalfmoveClock(chess.fen()) >= 150) return true;
  return repetitions >= 5;
}

/**
 * Returns true when a side may claim a draw (50-move rule or 3-fold repetition)
 * without the position already being an automatic terminal draw.
 */
export function isClaimableDraw(fenOrChess: string | Chess, repetitions = 0): boolean {
  const chess = typeof fenOrChess === 'string' ? new Chess(fenOrChess) : fenOrChess;
  if (isAutomaticTerminalDraw(chess, repetitions) || chess.isCheckmate()) return false;
  return getHalfmoveClock(chess.fen()) >= 100 || chess.isThreefoldRepetition() || repetitions >= 3;
}

export function isLegalMove(fen: string, moveSanOrUci: string): boolean {
  try {
    const chess = new Chess(fen);
    const result = chess.move(moveSanOrUci);
    return result !== null;
  } catch {
    return false;
  }
}

export function getLegalMoveCount(fen: string): number {
  const chess = new Chess(fen);
  return chess.moves().length;
}

export function getLegalTargetsForSquare(
  fen: string,
  square: Square
): Array<{ to: Square; isCapture: boolean; isPromotion: boolean }> {
  try {
    const chess = new Chess(fen);
    const moves = chess.moves({ square, verbose: true });
    const seen = new Set<string>();
    const targets: Array<{ to: Square; isCapture: boolean; isPromotion: boolean }> = [];
    for (const m of moves) {
      if (seen.has(m.to)) continue;
      seen.add(m.to);
      targets.push({
        to: m.to,
        isCapture: m.isCapture() || m.isEnPassant(),
        isPromotion: m.isPromotion(),
      });
    }
    return targets;
  } catch {
    return [];
  }
}

export function isPromotionMove(fen: string, from: Square, to: Square): boolean {
  try {
    const chess = new Chess(fen);
    const moves = chess.moves({ square: from, verbose: true });
    return moves.some((m) => m.to === to && m.isPromotion());
  } catch {
    return false;
  }
}

export function executeMove(
  fen: string,
  move: { from: Square; to: Square; promotion?: 'q' | 'r' | 'b' | 'n' }
): MoveExecutionResult | null {
  try {
    const chess = new Chess(fen);
    const played = chess.move(move);
    if (!played) return null;
    return {
      fen: chess.fen(),
      san: played.san,
      uci: `${played.from}${played.to}${played.promotion ?? ''}`,
      from: played.from,
      to: played.to,
      promotion: played.promotion,
      isCapture: played.isCapture() || played.isEnPassant(),
      isCheck: chess.inCheck(),
      isCheckmate: chess.isCheckmate(),
      isDraw: chess.isDraw(),
    };
  } catch {
    return null;
  }
}

export interface HintPositionInspection {
  sideToMove: Side;
  isCheckmate: boolean;
  isStalemate: boolean;
  isDraw: boolean;
  move: {
    san: string;
    from: Square;
    to: Square;
    piece: 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
    captured?: 'p' | 'n' | 'b' | 'r' | 'q';
    promotion?: 'q' | 'r' | 'b' | 'n';
    fenAfter: string;
    isCapture: boolean;
    isCheck: boolean;
  } | null;
}

export function inspectPositionForHint(
  fen: string,
  bestMoveUci?: string
): HintPositionInspection {
  const chess = new Chess(fen);
  const sideToMove: Side = chess.turn();
  const isCheckmate = chess.isCheckmate();
  const isStalemate = chess.isStalemate();
  const isDraw = isAutomaticTerminalDraw(chess);

  if (isCheckmate || isStalemate || isDraw || !bestMoveUci || bestMoveUci.length < 4) {
    return { sideToMove, isCheckmate, isStalemate, isDraw, move: null };
  }

  const from = bestMoveUci.slice(0, 2) as Square;
  const to = bestMoveUci.slice(2, 4) as Square;
  const promotion = (bestMoveUci[4] as 'q' | 'r' | 'b' | 'n' | undefined) ?? undefined;
  try {
    const played = chess.move({ from, to, promotion });
    if (!played) {
      return { sideToMove, isCheckmate, isStalemate, isDraw, move: null };
    }
    return {
      sideToMove,
      isCheckmate,
      isStalemate,
      isDraw,
      move: {
        san: played.san,
        from: played.from,
        to: played.to,
        piece: played.piece,
        captured: played.captured as 'p' | 'n' | 'b' | 'r' | 'q' | undefined,
        promotion: played.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
        fenAfter: chess.fen(),
        isCapture: played.isCapture() || played.isEnPassant(),
        isCheck: played.san.includes('+') || played.san.includes('#'),
      },
    };
  } catch {
    return { sideToMove, isCheckmate, isStalemate, isDraw, move: null };
  }
}

export function getKingInCheckSquare(fen: string): Square | null {
  try {
    const chess = new Chess(fen);
    if (!chess.inCheck()) return null;
    const turn = chess.turn();
    const board = chess.board();
    for (const row of board) {
      for (const piece of row) {
        if (piece && piece.type === 'k' && piece.color === turn) {
          return piece.square;
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Converts a sequence of UCI moves (e.g. ["e2e4", "e7e5"]) starting from `fen`
 * into SAN notation (e.g. ["e4", "e5"]). Stops cleanly if an invalid move is encountered.
 */
export function uciListToSan(fen: string, pvUci: string[]): string[] {
  try {
    const chess = new Chess(fen);
    const sans: string[] = [];
    for (const uci of pvUci) {
      if (uci.length < 4) break;
      const from = uci.slice(0, 2) as Square;
      const to = uci.slice(2, 4) as Square;
      const promotion = uci.length > 4 ? (uci[4] as 'q' | 'r' | 'b' | 'n') : undefined;
      const move = chess.move({ from, to, promotion });
      if (!move) break;
      sans.push(move.san);
    }
    return sans;
  } catch {
    return [];
  }
}

/**
 * Normalizes a FEN to its 4-field position key (pieces, turn, castling, en-passant)
 * for position evaluation caching across transpositions.
 */
export function normalizeFen(fen: string): string {
  const parts = fen.trim().split(/\s+/);
  return parts.slice(0, 4).join(' ');
}

function parseOptionalInt(val: string | null | undefined): number | undefined {
  if (!val) return undefined;
  const n = Number.parseInt(val, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function normalizeResult(val: string | null | undefined): GameResult {
  if (val === '1-0' || val === '0-1' || val === '1/2-1/2') return val;
  return '*';
}

export function parsePgnGame(pgn: string): ParsedGame {
  const loader = new Chess();
  loader.loadPgn(pgn);
  const headers = loader.header();
  const initialFen = headers.FEN ?? STANDARD_START_FEN;

  const replay = new Chess(initialFen);
  const verboseHistory = loader.history({ verbose: true });
  const moves: ParsedMove[] = verboseHistory.map((m, idx) => {
    const fenBefore = replay.fen();
    const played = replay.move({ from: m.from, to: m.to, promotion: m.promotion });
    return {
      ply: idx + 1,
      moveNumber: Math.floor(idx / 2) + 1,
      side: played.color,
      san: played.san,
      uci: `${played.from}${played.to}${played.promotion ?? ''}`,
      from: played.from,
      to: played.to,
      promotion: played.promotion,
      fenBefore,
      fenAfter: replay.fen(),
      isCapture: played.isCapture() || played.isEnPassant(),
      isCheck: replay.inCheck(),
    };
  });

  return {
    initialFen,
    whiteName: headers.White?.trim() || 'White',
    blackName: headers.Black?.trim() || 'Black',
    whiteElo: parseOptionalInt(headers.WhiteElo),
    blackElo: parseOptionalInt(headers.BlackElo),
    result: normalizeResult(headers.Result),
    event: headers.Event ?? undefined,
    date: headers.Date ?? undefined,
    eco: headers.ECO ?? undefined,
    timeControl: headers.TimeControl ?? undefined,
    moves,
  };
}

export { OPENING_BOOK, identifyOpening, type OpeningEntry } from './openings';

const PIECE_VALUES: Record<string, number> = {
  p: 100,
  n: 300,
  b: 320,
  r: 500,
  q: 900,
  k: 0,
};

export function getMaterialBalance(fen: string): { white: number; black: number; diff: number } {
  const chess = new Chess(fen);
  let white = 0;
  let black = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq) continue;
      const val = PIECE_VALUES[sq.type] ?? 0;
      if (sq.color === 'w') white += val;
      else black += val;
    }
  }
  return { white, black, diff: white - black };
}

export function detectTacticalPatterns(
  fenAfter: string,
  bestScore?: { type: 'cp' | 'mate'; value: number }
): string[] {
  const patterns: string[] = [];
  try {
    const chess = new Chess(fenAfter);
    if (chess.inCheck()) {
      patterns.push('Check');
    }
    if (bestScore?.type === 'mate' && Math.abs(bestScore.value) <= 5) {
      patterns.push(`Mate in ${Math.abs(bestScore.value)} threat`);
    }
  } catch {
    // Ignore invalid FEN
  }
  return patterns;
}

export function parsePgnMoves(pgn: string): { initialFen: string; moves: ParsedMove[] } {
  const { initialFen, moves } = parsePgnGame(pgn);
  return { initialFen, moves };
}

function sideMaterialScore(fen: string, side: Side): number {
  const bal = getMaterialBalance(fen);
  return side === 'w' ? bal.diff : -bal.diff;
}

function worstStaticCaptureDeltaOnSquare(
  fen: string,
  defenderSide: Side,
  targetSquare: Square,
  baseMaterial: number
): number {
  const board = new Chess(fen);
  let worstDelta = 0;
  for (const m of board.moves({ verbose: true })) {
    if (m.to !== targetSquare || !m.captured) continue;
    if ((PIECE_VALUES[m.captured] ?? 0) < 300) continue;

    const afterCap = new Chess(fen);
    afterCap.move({ from: m.from, to: m.to, promotion: m.promotion });
    const recaps = afterCap
      .moves({ verbose: true })
      .filter((r) => r.to === targetSquare && (r.isCapture() || r.isEnPassant()));
    const bestRecapGain = recaps.length > 0 ? (PIECE_VALUES[m.piece] ?? 0) : 0;
    const netDelta = sideMaterialScore(afterCap.fen(), defenderSide) + bestRecapGain - baseMaterial;
    if (netDelta < worstDelta) {
      worstDelta = netDelta;
    }
  }
  return worstDelta;
}

/**
 * Checks whether moving `fenBefore -> fenAfter` offers or sacrifices >= 100 cp on `moveTo`,
 * >= 150 cp newly exposed non-pawn material, or >= 150 cp net material along `pvUci`.
 */
export function detectMaterialSacrifice(params: {
  fenBefore: string;
  fenAfter: string;
  side: Side;
  moveTo: Square;
  pvUci?: string[];
}): boolean {
  const { fenBefore, fenAfter, side, moveTo, pvUci } = params;
  try {
    const baseMaterial = sideMaterialScore(fenBefore, side);

    if (pvUci && pvUci.length > 0) {
      const sim = new Chess(fenAfter);
      let sawOppPieceCapture = false;
      for (let i = 0; i < Math.min(pvUci.length, 4); i++) {
        const uci = pvUci[i];
        if (!uci || uci.length < 4) break;
        const played = sim.move({
          from: uci.slice(0, 2) as Square,
          to: uci.slice(2, 4) as Square,
          promotion: uci[4] as 'q' | 'r' | 'b' | 'n' | undefined,
        });
        if (!played || (!played.isCapture() && !played.isEnPassant())) break;
        if (i === 0 && (PIECE_VALUES[played.captured ?? 'p'] ?? 0) >= 300) {
          sawOppPieceCapture = true;
        }
      }
      if (sawOppPieceCapture && sideMaterialScore(sim.fen(), side) - baseMaterial <= -150) {
        return true;
      }
    }

    const afterBoard = new Chess(fenAfter);
    const candidateSquares = new Set<Square>();
    for (const m of afterBoard.moves({ verbose: true })) {
      if (m.captured && (PIECE_VALUES[m.captured] ?? 0) >= 300) {
        candidateSquares.add(m.to);
      }
    }
    if (candidateSquares.size === 0) return false;

    const fenParts = fenBefore.split(' ');
    fenParts[1] = side === 'w' ? 'b' : 'w';
    fenParts[3] = '-';
    const oppBeforeFen = fenParts.join(' ');

    for (const sq of candidateSquares) {
      const afterDelta = worstStaticCaptureDeltaOnSquare(fenAfter, side, sq, baseMaterial);
      if (sq === moveTo && afterDelta <= -100) {
        return true;
      }
      if (afterDelta <= -150) {
        let beforeDelta = 0;
        try {
          beforeDelta = worstStaticCaptureDeltaOnSquare(oppBeforeFen, side, sq, baseMaterial);
        } catch {
          beforeDelta = 0;
        }
        if (afterDelta < beforeDelta - 50) {
          return true;
        }
      }
    }
    return false;
  } catch {
    return false;
  }
}
