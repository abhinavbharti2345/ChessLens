import { Clock, Cpu, Info, Play, Zap } from 'lucide-react';
import { ENGINE_PRESETS } from '@chesslens/shared-config';
import type { EngineVariant, PerformancePreset } from '@chesslens/shared-types';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { cn } from '@/utils/cn';
import { estimateReviewTime } from '../utils/estimateReviewTime';

interface ReviewSetupCardProps {
  plyCount: number;
  engineVariant: EngineVariant;
  preset: PerformancePreset;
  isMultiThreaded: boolean;
  hasExistingReview: boolean;
  onChangeEngineVariant: (variant: EngineVariant) => void;
  onChangePreset: (preset: Exclude<PerformancePreset, 'custom'>) => void;
  onStartReview: () => void;
  onCancel?: () => void;
}

const PRESET_ORDER: Array<Exclude<PerformancePreset, 'custom'>> = [
  'quick',
  'standard',
  'deep',
  'maximum',
];

export function ReviewSetupCard({
  plyCount,
  engineVariant,
  preset,
  isMultiThreaded,
  hasExistingReview,
  onChangeEngineVariant,
  onChangePreset,
  onStartReview,
  onCancel,
}: ReviewSetupCardProps) {
  const estimate = estimateReviewTime({
    plyCount,
    preset,
    engineVariant,
    isMultiThreaded,
  });

  return (
    <Card className="space-y-3 bg-[#21201d]">
      <div className="flex items-center justify-between border-b border-borderSubtle pb-2">
        <div className="flex items-center gap-2">
          <Cpu className="h-4 w-4 text-accentPrimary" />
          <span className="text-xs font-bold text-white">Configure Game Review</span>
        </div>
        <span className="font-mono text-[11px] text-textSecondary">{plyCount} plies</span>
      </div>

      {/* Engine Model Selector */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-textSecondary">
          Stockfish Model
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => onChangeEngineVariant('lite')}
            className={cn(
              'rounded-control border p-2 text-left transition-colors',
              engineVariant === 'lite'
                ? 'border-accentPrimary bg-accentPrimary/15 text-white'
                : 'border-borderSubtle bg-[#262522] text-textSecondary hover:text-white'
            )}
          >
            <div className="flex items-center justify-between text-xs font-bold">
              <span>SF 19 Lite</span>
              <Zap className="h-3.5 w-3.5 text-accentPrimary" />
            </div>
            <div className="mt-0.5 text-[10px] text-textSecondary">1.6 MB • Fast</div>
          </button>

          <button
            type="button"
            onClick={() => onChangeEngineVariant('full')}
            className={cn(
              'rounded-control border p-2 text-left transition-colors',
              engineVariant === 'full'
                ? 'border-accentPrimary bg-accentPrimary/15 text-white'
                : 'border-borderSubtle bg-[#262522] text-textSecondary hover:text-white'
            )}
          >
            <div className="flex items-center justify-between text-xs font-bold">
              <span>SF 19 Full</span>
              <Cpu className="h-3.5 w-3.5 text-[#f0c15c]" />
            </div>
            <div className="mt-0.5 text-[10px] text-textSecondary">94.5 MB • Max Accuracy</div>
          </button>
        </div>
      </div>

      {/* Depth Preset Selector */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-textSecondary">
            Analysis Depth
          </span>
          <div className="group relative inline-flex items-center">
            <button
              type="button"
              aria-label="What is analysis depth?"
              className="inline-flex h-4 w-4 items-center justify-center rounded-full text-textSecondary transition-colors hover:text-white focus:outline-none focus:text-white"
            >
              <Info className="h-3.5 w-3.5" />
            </button>
            <div
              role="tooltip"
              className="pointer-events-none absolute left-1/2 top-full z-30 mt-1.5 hidden w-60 -translate-x-1/2 rounded-control border border-borderSubtle bg-[#181715] p-2.5 text-[11px] font-normal normal-case leading-relaxed text-textPrimary shadow-lg group-hover:block group-focus-within:block"
            >
              Controls how far ahead the computer thinks on every move (e.g.,{' '}
              <span className="font-mono text-white">d=18</span> looks 9 moves ahead for both
              players). Higher depth is smarter and more accurate, but takes longer to finish.
            </div>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {PRESET_ORDER.map((key) => {
            const cfg = ENGINE_PRESETS[key];
            const active = preset === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => onChangePreset(key)}
                className={cn(
                  'flex items-center justify-between rounded-control border px-2.5 py-1.5 text-xs transition-colors',
                  active
                    ? 'border-accentPrimary bg-accentPrimary/15 font-semibold text-white'
                    : 'border-borderSubtle bg-[#262522] text-textSecondary hover:text-white'
                )}
              >
                <span>{cfg.label}</span>
                <span className="font-mono text-[10px]">d={cfg.depth}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Expected Time Banner */}
      <div className="flex items-center justify-between rounded-control border border-borderSubtle bg-[#262522] px-2.5 py-2 text-xs">
        <span className="flex items-center gap-1.5 text-textSecondary">
          <Clock className="h-3.5 w-3.5 text-accentPrimary" />
          <span>Estimated Time</span>
        </span>
        <span className="font-mono font-bold text-white tabular-nums">{estimate.label}</span>
      </div>

      <div className="flex items-center gap-2">
        <Button className="flex-1" size="sm" onClick={onStartReview}>
          <Play className="h-3.5 w-3.5" />
          <span>Start Game Review</span>
        </Button>
        {hasExistingReview && onCancel && (
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </Card>
  );
}
