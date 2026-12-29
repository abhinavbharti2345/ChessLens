import { Chess } from 'chess.js';

export interface TextSegment {
  type: 'text' | 'move';
  content: string;
  validMove?: boolean;
  /** The board FEN in which `content` is a legal move (advances inside continuation lines). */
  fen?: string;
}

export interface MoveValidationOptions {
  /** Optional fallback root FEN (e.g. `fenBefore` for alternative best lines) when `fen` is `fenAfter`. */
  alternateFen?: string | null;
}

const SAN_TOKEN_REGEX =
  /\b(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?|[a-h](?:x[a-h])?[1-8](?:=[QRBN])?[+#]?)\b/g;

// Delimiters allowed between moves inside a chess variation line (whitespace, move numbers, arrows, bold/code markers)
const CONTINUATION_GAP_REGEX = /^[\s\d.,:;()\-→>*_`]*$/;

function tryStartLineBoard(fen: string | null | undefined, san: string): Chess | null {
  if (!fen) return null;
  try {
    const board = new Chess(fen);
    board.move(san);
    return board;
  } catch {
    return null;
  }
}

/**
 * Parses AI coach text and validates SAN move tokens against `fen` (and optional `alternateFen`),
 * advancing a Chess cursor through sequential moves inside variation lines.
 * Legal moves are marked as clickable pills with the exact FEN at that ply; illegal moves remain plain text.
 */
export function parseAndValidateCoachMoves(
  text: string,
  fen: string | null,
  options?: MoveValidationOptions
): TextSegment[] {
  const alternateFen = options?.alternateFen ?? null;
  if (!fen && !alternateFen) {
    return [{ type: 'text', content: text }];
  }

  const segments: TextSegment[] = [];
  let lastIndex = 0;
  let lineBoard: Chess | null = null;

  for (const match of text.matchAll(SAN_TOKEN_REGEX)) {
    const token = match[0];
    const index = match.index ?? 0;
    const gap = text.slice(lastIndex, index);

    if (index > lastIndex) {
      segments.push({ type: 'text', content: gap });
    }

    const continuesLine = lineBoard !== null && CONTINUATION_GAP_REGEX.test(gap);
    let moveFen: string | null = null;

    if (continuesLine && lineBoard) {
      const fenBeforeStep = lineBoard.fen();
      try {
        lineBoard.move(token);
        moveFen = fenBeforeStep;
      } catch {
        lineBoard = null;
      }
    } else {
      lineBoard = null;
    }

    if (!moveFen) {
      const fromPrimary = tryStartLineBoard(fen, token);
      if (fromPrimary && fen) {
        lineBoard = fromPrimary;
        moveFen = fen;
      } else {
        const fromAlt = tryStartLineBoard(alternateFen, token);
        if (fromAlt && alternateFen) {
          lineBoard = fromAlt;
          moveFen = alternateFen;
        }
      }
    }

    if (moveFen) {
      segments.push({ type: 'move', content: token, validMove: true, fen: moveFen });
    } else {
      lineBoard = null;
      segments.push({ type: 'text', content: token });
    }

    lastIndex = index + token.length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', content: text.slice(lastIndex) });
  }

  return segments;
}
