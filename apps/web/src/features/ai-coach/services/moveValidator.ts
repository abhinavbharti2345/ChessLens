import { isLegalMove } from '@chesslens/chess-core';

export interface TextSegment {
  type: 'text' | 'move';
  content: string;
  validMove?: boolean;
}

const SAN_TOKEN_REGEX =
  /\b(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?|[a-h](?:x[a-h])?[1-8](?:=[QRBN])?[+#]?)\b/g;

/**
 * Parses AI coach text and validates any SAN move tokens against `fen`.
 * Legal moves are marked as clickable move pills; illegal hallucinated moves remain plain text.
 */
export function parseAndValidateCoachMoves(text: string, fen: string | null): TextSegment[] {
  if (!fen) {
    return [{ type: 'text', content: text }];
  }

  const segments: TextSegment[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(SAN_TOKEN_REGEX)) {
    const token = match[0];
    const index = match.index ?? 0;

    if (index > lastIndex) {
      segments.push({ type: 'text', content: text.slice(lastIndex, index) });
    }

    const legal = isLegalMove(fen, token);
    if (legal) {
      segments.push({ type: 'move', content: token, validMove: true });
    } else {
      segments.push({ type: 'text', content: token });
    }

    lastIndex = index + token.length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', content: text.slice(lastIndex) });
  }

  return segments;
}
