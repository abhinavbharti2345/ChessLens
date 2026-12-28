import type { ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';
import type { MoveClassification } from '@chesslens/shared-types';
import { Button } from '@/components/ui/Button';
import { cn } from '@/utils/cn';
import { useBoardStore } from '../store/useBoardStore';

interface MoveListProps {
  classificationsByPly?: Record<number, MoveClassification>;
  renderBadge?: (classification: MoveClassification) => ReactNode;
}

export function MoveList({ classificationsByPly, renderBadge }: MoveListProps = {}) {
  const { mainlineMoves, currentPly, variation, goToPly, exitVariation } = useBoardStore();

  const pairs: Array<{
    moveNumber: number;
    white?: (typeof mainlineMoves)[number];
    black?: (typeof mainlineMoves)[number];
  }> = [];

  for (let i = 0; i < mainlineMoves.length; i += 2) {
    const white = mainlineMoves[i];
    const black = mainlineMoves[i + 1];
    if (white) {
      pairs.push({ moveNumber: white.moveNumber, white, black });
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {variation && (
        <div className="flex shrink-0 items-center justify-between gap-2 rounded-control border border-accentPrimary/40 bg-accentPrimary/15 px-3 py-1.5 text-xs">
          <div className="truncate font-mono text-accentSecondary">
            Exploring: {variation.moves.map((m) => m.san).join(' ')}
          </div>
          <Button variant="ghost" size="sm" onClick={exitVariation} className="h-6 px-2 text-xs">
            <RotateCcw className="h-3 w-3" />
            <span>Mainline</span>
          </Button>
        </div>
      )}

      <div className="min-h-[160px] flex-1 overflow-y-auto rounded-control border border-borderSubtle bg-[#21201d] font-mono text-xs tabular-nums">
        {pairs.length === 0 ? (
          <p className="p-3 text-center font-sans text-textSecondary">
            No moves yet. Play a move on the board or import a game.
          </p>
        ) : (
          <div>
            {pairs.map((pair, idx) => (
              <div
                key={pair.moveNumber}
                className={cn(
                  'grid grid-cols-[42px_1fr_1fr] items-center gap-1 px-2 py-0.5',
                  idx % 2 === 1 ? 'bg-[#2b2926]' : 'bg-[#262522]'
                )}
              >
                <span className="px-1 py-1 text-[#989795]">{pair.moveNumber}.</span>
                {pair.white && (
                  <button
                    type="button"
                    onClick={() => goToPly(pair.white!.ply)}
                    className={cn(
                      'flex items-center justify-between gap-1 rounded-[3px] px-2 py-1 text-left transition-colors',
                      !variation && currentPly === pair.white.ply
                        ? 'bg-[#484542] text-white font-bold'
                        : 'hover:bg-[#3c3a37] text-[#e5e4e0]'
                    )}
                  >
                    <span>{pair.white.san}</span>
                    {classificationsByPly?.[pair.white.ply] &&
                      renderBadge?.(classificationsByPly[pair.white.ply]!)}
                  </button>
                )}
                {pair.black ? (
                  <button
                    type="button"
                    onClick={() => goToPly(pair.black!.ply)}
                    className={cn(
                      'flex items-center justify-between gap-1 rounded-[3px] px-2 py-1 text-left transition-colors',
                      !variation && currentPly === pair.black.ply
                        ? 'bg-[#484542] text-white font-bold'
                        : 'hover:bg-[#3c3a37] text-[#e5e4e0]'
                    )}
                  >
                    <span>{pair.black.san}</span>
                    {classificationsByPly?.[pair.black.ply] &&
                      renderBadge?.(classificationsByPly[pair.black.ply]!)}
                  </button>
                ) : (
                  <span />
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
