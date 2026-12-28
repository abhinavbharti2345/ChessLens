import type { EngineScore, Side } from '@chesslens/shared-types';

/**
 * Format a White-perspective EngineScore into explicit human-readable text
 * so an 8B model never confuses +/- signs or mate sides.
 */
export function formatCoachEvalText(score: EngineScore): string {
  if (score.type === 'mate') {
    const abs = Math.abs(score.value);
    if (score.value > 0) return `Mate in ${abs} for White`;
    if (score.value < 0) return `Mate in ${abs} for Black`;
    return 'Checkmate';
  }
  const pawns = (score.value / 100).toFixed(2);
  if (Math.abs(score.value) < 15) {
    return `${score.value >= 0 ? '+' : ''}${pawns} (Equal)`;
  }
  if (score.value > 0) {
    return `+${pawns} (White advantage)`;
  }
  return `${pawns} (Black advantage)`;
}

/**
 * Format a SAN move sequence with explicit move numbers and White/Black dots.
 * Example: startMove=12, startSide='b', ['Bg4', 'f3'] -> "12... Bg4 13. f3"
 */
export function formatNumberedSanLine(
  moves: string[],
  startMoveNumber: number,
  startSide: Side
): string {
  if (moves.length === 0) return '';
  const parts: string[] = [];
  let moveNum = startMoveNumber;
  let side = startSide;

  for (let i = 0; i < moves.length; i++) {
    const san = moves[i];
    if (!san) continue;
    if (side === 'w') {
      parts.push(`${moveNum}. ${san}`);
      side = 'b';
    } else {
      if (i === 0) {
        parts.push(`${moveNum}... ${san}`);
      } else {
        parts.push(san);
      }
      side = 'w';
      moveNum += 1;
    }
  }
  return parts.join(' ');
}
