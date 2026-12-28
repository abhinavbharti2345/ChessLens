import type { AnalyzedPly, MoveClassification } from '@chesslens/shared-types';
import { Card } from '@/components/ui/Card';
import { cn } from '@/utils/cn';
import { CLASSIFICATION_META, ClassificationBadge } from './ClassificationBadge';

interface AccuracySummaryCardsProps {
  whiteName: string;
  blackName: string;
  whiteAccuracy: number | null;
  blackAccuracy: number | null;
  whiteEPR: number | null;
  blackEPR: number | null;
  plies: AnalyzedPly[];
}

const DISPLAY_TIERS: MoveClassification[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'book',
  'inaccuracy',
  'mistake',
  'blunder',
  'forced',
];

export function AccuracySummaryCards({
  whiteName,
  blackName,
  whiteAccuracy,
  blackAccuracy,
  whiteEPR,
  blackEPR,
  plies,
}: AccuracySummaryCardsProps) {
  if (whiteAccuracy === null || blackAccuracy === null) return null;

  const countTier = (side: 'w' | 'b', tier: MoveClassification) =>
    plies.filter((p) => p.side === side && p.classification === tier).length;

  return (
    <Card className="space-y-3 bg-[#21201d]">
      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-control border border-borderSubtle bg-[#262522] p-2.5">
          <div className="truncate text-xs text-textSecondary">{whiteName} (White)</div>
          <div className="mt-1 font-mono text-xl font-bold text-white tabular-nums">
            {whiteAccuracy.toFixed(1)}%
          </div>
          {whiteEPR !== null && (
            <div className="text-[11px] text-textSecondary tabular-nums">Est. EPR: {whiteEPR}</div>
          )}
        </div>

        <div className="rounded-control border border-borderSubtle bg-[#262522] p-2.5">
          <div className="truncate text-xs text-textSecondary">{blackName} (Black)</div>
          <div className="mt-1 font-mono text-xl font-bold text-white tabular-nums">
            {blackAccuracy.toFixed(1)}%
          </div>
          {blackEPR !== null && (
            <div className="text-[11px] text-textSecondary tabular-nums">Est. EPR: {blackEPR}</div>
          )}
        </div>
      </div>

      <div className="space-y-1.5 px-2">
        {DISPLAY_TIERS.map((tier) => {
          const textClass = CLASSIFICATION_META[tier].textClass;
          return (
            <div
              key={tier}
              className="grid grid-cols-[1fr_130px_1fr] items-center gap-2 text-xs tabular-nums"
            >
              <span className={cn('text-right font-mono font-bold', textClass)}>
                {countTier('w', tier)}
              </span>
              <div className="flex items-center justify-start pl-3">
                <ClassificationBadge classification={tier} showLabel size={20} />
              </div>
              <span className={cn('text-left font-mono font-bold', textClass)}>
                {countTier('b', tier)}
              </span>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
