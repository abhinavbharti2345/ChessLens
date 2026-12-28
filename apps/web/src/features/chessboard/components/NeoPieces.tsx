import type { CustomPieceFn } from 'react-chessboard/dist/chessboard/types';

function makeNeoPiece(pieceCode: string): CustomPieceFn {
  return ({ squareWidth }) => (
    <img
      src={`/pieces/neo/${pieceCode}.png`}
      alt={pieceCode}
      width={squareWidth}
      height={squareWidth}
      draggable={false}
      className="select-none pointer-events-none"
      style={{ width: squareWidth, height: squareWidth, objectFit: 'contain' }}
    />
  );
}

export const NEO_PIECES: Record<string, CustomPieceFn> = {
  wP: makeNeoPiece('wP'),
  wN: makeNeoPiece('wN'),
  wB: makeNeoPiece('wB'),
  wR: makeNeoPiece('wR'),
  wQ: makeNeoPiece('wQ'),
  wK: makeNeoPiece('wK'),
  bP: makeNeoPiece('bP'),
  bN: makeNeoPiece('bN'),
  bB: makeNeoPiece('bB'),
  bR: makeNeoPiece('bR'),
  bQ: makeNeoPiece('bQ'),
  bK: makeNeoPiece('bK'),
};
