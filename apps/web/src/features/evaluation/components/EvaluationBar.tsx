import { formatEngineScore, scoreToEvalBarPercent } from '@chesslens/engine-core';
import type { EngineScore } from '@chesslens/shared-types';
import { cn } from '@/utils/cn';

interface EvaluationBarProps {
  score: EngineScore | null;
  orientation?: 'white' | 'black';
  className?: string;
}

export function EvaluationBar({
  score,
  orientation = 'white',
  className,
}: EvaluationBarProps) {
  const effectiveScore: EngineScore = score ?? { type: 'cp', value: 0 };
  const whitePercent = scoreToEvalBarPercent(effectiveScore);
  const label = score ? formatEngineScore(score) : '0.0';
  const whiteAdvantage =
    effectiveScore.type === 'mate' ? effectiveScore.value > 0 : effectiveScore.value >= 0;

  return (
    <div
      aria-label={`Position evaluation ${label}`}
      className={cn(
        'relative flex min-h-[260px] w-8 shrink-0 self-stretch flex-col overflow-hidden rounded-[2px] border border-[#1a1917] bg-[#403d39]',
        className
      )}
    >
      <div
        className="w-full bg-[#ffffff] transition-all duration-300 ease-out"
        style={{
          height: `${whitePercent}%`,
          order: orientation === 'white' ? 2 : 1,
        }}
      />
      <div
        className="w-full flex-1 bg-[#403d39]"
        style={{
          order: orientation === 'white' ? 1 : 2,
        }}
      />

      <span
        className={cn(
          'pointer-events-none absolute inset-x-0 z-10 px-0.5 text-center font-mono text-[10px] font-bold leading-none tabular-nums',
          whiteAdvantage ? 'bottom-1.5 text-[#262522]' : 'top-1.5 text-[#ffffff]'
        )}
      >
        {label}
      </span>
    </div>
  );
}
