import type { Square } from 'chess.js';
import type { ParsedMove } from '@chesslens/chess-core';
import type { MoveClassification } from '@chesslens/shared-types';

export interface BoardArrow {
  from: Square;
  to: Square;
  color: string;
  opacity?: number;
  strokeWidth?: number;
}

export interface BoardMoveItem extends ParsedMove {
  classification?: MoveClassification;
}

export interface VariationBranch {
  anchorPly: number;
  moves: ParsedMove[];
  cursorIndex: number; // -1 means at anchor, 0..N-1 inside variation
}
