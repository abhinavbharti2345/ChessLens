import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Chessboard } from 'react-chessboard';
import type { Square } from 'chess.js';
import {
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  FlipVertical2,
  Pause,
  Play,
} from 'lucide-react';
import {
  getKingInCheckSquare,
  getLegalTargetsForSquare,
  isPromotionMove,
} from '@chesslens/chess-core';
import { Button } from '@/components/ui/Button';
import { useBoardStore } from '../store/useBoardStore';
import { NEO_PIECES } from './NeoPieces';

interface ChessboardPanelProps {
  boardWidth?: number;
  showControlsBar?: boolean;
  hintOriginSquare?: string | null;
  squareBadge?: {
    square: string;
    badge: ReactNode;
  } | null;
  onMoveAttempt?: (
    from: Square,
    to: Square,
    promotion?: 'q' | 'r' | 'b' | 'n'
  ) => boolean;
}

function squareBadgePosition(square: string, orientation: 'white' | 'black') {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  const col = orientation === 'white' ? file : 7 - file;
  const row = orientation === 'white' ? 7 - rank : rank;
  return {
    left: `${col * 12.5 + 8.0}%`,
    top: `${row * 12.5 + 0.35}%`,
  };
}

export function BoardPlaybackControls() {
  const {
    isAutoPlaying,
    currentPly,
    mainlineMoves,
    variation,
    firstMove,
    prevMove,
    nextMove,
    lastMove,
    flipBoard,
    setAutoPlaying,
  } = useBoardStore();

  const atStart = !variation && currentPly === 0;
  const atEnd = !variation && currentPly >= mainlineMoves.length;

  return (
    <div className="flex w-full items-center justify-between gap-1 rounded-control bg-[#21201d] p-1.5 border border-borderSubtle">
      <Button
        variant="ghost"
        size="sm"
        className="flex-1 text-[#b3b1ad] hover:bg-elevated hover:text-white"
        onClick={firstMove}
        disabled={atStart}
        aria-label="First move"
        title="First move (Up Arrow)"
      >
        <ChevronFirst className="h-5 w-5" />
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="flex-1 text-[#b3b1ad] hover:bg-elevated hover:text-white"
        onClick={prevMove}
        disabled={atStart}
        aria-label="Previous move"
        title="Previous move (Left Arrow)"
      >
        <ChevronLeft className="h-5 w-5" />
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="flex-1 text-[#b3b1ad] hover:bg-elevated hover:text-white"
        onClick={() => setAutoPlaying(!isAutoPlaying)}
        disabled={mainlineMoves.length === 0 || atEnd}
        aria-label={isAutoPlaying ? 'Pause auto-play' : 'Play moves'}
      >
        {isAutoPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="flex-1 text-[#b3b1ad] hover:bg-elevated hover:text-white"
        onClick={nextMove}
        disabled={atEnd && !variation}
        aria-label="Next move"
        title="Next move (Right Arrow)"
      >
        <ChevronRight className="h-5 w-5" />
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="flex-1 text-[#b3b1ad] hover:bg-elevated hover:text-white"
        onClick={lastMove}
        disabled={atEnd}
        aria-label="Last move"
        title="Last move (Down Arrow)"
      >
        <ChevronLast className="h-5 w-5" />
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="text-[#b3b1ad] hover:bg-elevated hover:text-white"
        onClick={flipBoard}
        aria-label="Flip board"
        title="Flip board (F)"
      >
        <FlipVertical2 className="h-4 w-4" />
      </Button>
    </div>
  );
}

export function ChessboardPanel({
  boardWidth: explicitWidth,
  showControlsBar = true,
  hintOriginSquare = null,
  squareBadge = null,
  onMoveAttempt,
}: ChessboardPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [measuredWidth, setMeasuredWidth] = useState<number>(explicitWidth ?? 560);

  useEffect(() => {
    if (explicitWidth !== undefined) {
      setMeasuredWidth(explicitWidth);
      return;
    }
    const el = containerRef.current;
    if (!el) return;

    const update = () => {
      const w = el.getBoundingClientRect().width;
      const maxH = typeof window !== 'undefined' ? window.innerHeight - 92 : 760;
      if (w > 0) {
        setMeasuredWidth(Math.max(280, Math.min(1000, Math.floor(Math.min(w, maxH)))));
      }
    };
    update();

    window.addEventListener('resize', update);
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(update);
      observer.observe(el);
      return () => {
        observer.disconnect();
        window.removeEventListener('resize', update);
      };
    }
    return () => window.removeEventListener('resize', update);
  }, [explicitWidth]);

  const {
    orientation,
    selectedSquare,
    isAutoPlaying,
    arrows,
    setSelectedSquare,
    playUserMove,
    firstMove,
    prevMove,
    nextMove,
    lastMove,
    flipBoard,
    getCurrentFen,
    getLastMoveSquares,
  } = useBoardStore();

  const currentFen = getCurrentFen();
  const lastMoveSquares = getLastMoveSquares();
  const checkSquare = useMemo(() => getKingInCheckSquare(currentFen), [currentFen]);

  useEffect(() => {
    if (!isAutoPlaying) return;
    const id = window.setInterval(() => {
      useBoardStore.getState().nextMove();
    }, 900);
    return () => window.clearInterval(id);
  }, [isAutoPlaying]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        prevMove();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        nextMove();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        firstMove();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        lastMove();
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        flipBoard();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [prevMove, nextMove, firstMove, lastMove, flipBoard]);

  const customSquareStyles = useMemo(() => {
    const styles: Record<string, CSSProperties> = {};

    if (lastMoveSquares) {
      styles[lastMoveSquares.from] = { backgroundColor: 'rgba(246, 246, 105, 0.5)' };
      styles[lastMoveSquares.to] = { backgroundColor: 'rgba(186, 202, 43, 0.55)' };
    }

    if (hintOriginSquare) {
      styles[hintOriginSquare] = {
        ...styles[hintOriginSquare],
        backgroundColor: 'rgba(251, 191, 36, 0.3)',
        boxShadow: 'inset 0 0 0 3px rgba(251, 191, 36, 0.95)',
      };
    }

    if (checkSquare) {
      styles[checkSquare] = {
        background: 'radial-gradient(circle, rgba(202,52,49,0.85) 0%, rgba(202,52,49,0) 75%)',
      };
    }

    if (selectedSquare) {
      styles[selectedSquare] = { backgroundColor: 'rgba(246, 246, 105, 0.6)' };
      const targets = getLegalTargetsForSquare(currentFen, selectedSquare);
      for (const target of targets) {
        styles[target.to] = {
          ...styles[target.to],
          background: target.isCapture
            ? 'radial-gradient(circle, transparent 58%, rgba(0, 0, 0, 0.25) 60%)'
            : 'radial-gradient(circle, rgba(0, 0, 0, 0.22) 20%, transparent 22%)',
        };
      }
    }

    return styles;
  }, [lastMoveSquares, hintOriginSquare, checkSquare, selectedSquare, currentFen]);

function squareToCenter(square: Square, orientation: 'white' | 'black'): { x: number; y: number } {
  const fileIdx = square.charCodeAt(0) - 97; // a=0 .. h=7
  const rankIdx = Number(square[1]) - 1;    // 1=0 .. 8=7
  const col = orientation === 'white' ? fileIdx : 7 - fileIdx;
  const row = orientation === 'white' ? 7 - rankIdx : rankIdx;
  return { x: col * 100 + 50, y: row * 100 + 50 };
}

  const handleDrop = (sourceSquare: Square, targetSquare: Square): boolean => {
    const promo = isPromotionMove(currentFen, sourceSquare, targetSquare) ? 'q' : undefined;
    return (onMoveAttempt ?? playUserMove)(sourceSquare, targetSquare, promo);
  };

  const handleSquareClick = (square: Square) => {
    if (selectedSquare) {
      if (selectedSquare === square) {
        setSelectedSquare(null);
        return;
      }
      const promo = isPromotionMove(currentFen, selectedSquare, square) ? 'q' : undefined;
      const moved = (onMoveAttempt ?? playUserMove)(selectedSquare, square, promo);
      if (moved) return;
    }
    const targets = getLegalTargetsForSquare(currentFen, square);
    setSelectedSquare(targets.length > 0 ? square : null);
  };

  return (
    <div className="flex w-full flex-col items-center gap-2">
      <div
        ref={containerRef}
        className="flex w-full justify-center overflow-hidden rounded-[2px] shadow-md"
      >
        <div className="relative" style={{ width: measuredWidth, height: measuredWidth }}>
          <Chessboard
            id="chesslens-main-board"
            position={currentFen}
            boardOrientation={orientation}
            boardWidth={measuredWidth}
            onPieceDrop={handleDrop}
            onSquareClick={handleSquareClick}
            customPieces={NEO_PIECES}
            customSquareStyles={customSquareStyles}
            customDarkSquareStyle={{ backgroundColor: '#769656' }}
            customLightSquareStyle={{ backgroundColor: '#eeeed2' }}
            customNotationStyle={{ fontWeight: 700, fontSize: '12px' }}
            areArrowsAllowed={false}
          />

          {arrows.length > 0 && (
            <svg
              viewBox="0 0 800 800"
              className="pointer-events-none absolute inset-0 z-20 h-full w-full"
            >
              {arrows.map((arrow, idx) => {
                const start = squareToCenter(arrow.from, orientation);
                const end = squareToCenter(arrow.to, orientation);
                const dx = end.x - start.x;
                const dy = end.y - start.y;
                const len = Math.hypot(dx, dy);
                if (len < 1) return null;
                const ux = dx / len;
                const uy = dy / len;
                const strokeW = arrow.strokeWidth ?? 16;
                const scale = strokeW / 16;
                const headLen = 28 * scale;
                const headWidth = 22 * scale;
                const tipX = end.x - ux * 10;
                const tipY = end.y - uy * 10;
                const baseX = tipX - ux * headLen;
                const baseY = tipY - uy * headLen;
                const perpX = -uy;
                const perpY = ux;
                const p1 = `${tipX},${tipY}`;
                const p2 = `${baseX + perpX * headWidth},${baseY + perpY * headWidth}`;
                const p3 = `${baseX - perpX * headWidth},${baseY - perpY * headWidth}`;
                return (
                  <g key={`${arrow.from}-${arrow.to}-${idx}`} opacity={arrow.opacity ?? 0.88}>
                    <line
                      x1={start.x + ux * 14}
                      y1={start.y + uy * 14}
                      x2={baseX}
                      y2={baseY}
                      stroke={arrow.color}
                      strokeWidth={strokeW}
                      strokeLinecap="round"
                    />
                    <polygon points={`${p1} ${p2} ${p3}`} fill={arrow.color} />
                  </g>
                );
              })}
            </svg>
          )}

          {squareBadge && (
            <div
              className="pointer-events-none absolute z-30 drop-shadow-[0_2px_4px_rgba(0,0,0,0.75)]"
              style={squareBadgePosition(squareBadge.square, orientation)}
            >
              {squareBadge.badge}
            </div>
          )}
        </div>
      </div>

      {showControlsBar && (
        <div className="w-full max-w-[680px]">
          <BoardPlaybackControls />
        </div>
      )}
    </div>
  );
}
