import { Clock, Cpu, Info, Play, Sparkles, Zap } from 'lucide-react';
import { ADAPTIVE_ANALYSIS_DEFAULTS, ENGINE_PRESETS } from '@chesslens/shared-config';
import type { AnalysisMode, EngineVariant, PerformancePreset } from '@chesslens/shared-types';
import type { EngineBackend, EnginePowerMode } from '@chesslens/engine-core';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { cn } from '@/utils/cn';
import { estimateReviewTime } from '../utils/estimateReviewTime';

interface ReviewSetupCardProps {
  plyCount: number;
  engineVariant: EngineVariant;
  preset: PerformancePreset;
  analysisMode?: AnalysisMode;
  backend?: EngineBackend;
  nativeAvailable?: boolean;
  powerMode?: EnginePowerMode;
  onChangeBackend?: (backend: EngineBackend) => void;
  onChangePowerMode?: (mode: EnginePowerMode) => void;
  onRestore?: () => void;
  isMultiThreaded: boolean;
  hasExistingReview: boolean;
  onChangeEngineVariant: (variant: EngineVariant) => void;
  onChangePreset: (preset: Exclude<PerformancePreset, 'custom'>) => void;
  onChangeAnalysisMode?: (mode: AnalysisMode) => void;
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
  analysisMode = 'fixed',
  backend = 'wasm',
  nativeAvailable,
  powerMode,
  onChangeBackend,
  onChangePowerMode,
  onRestore,
  isMultiThreaded,
  hasExistingReview,
  onChangeEngineVariant,
  onChangePreset,
  onChangeAnalysisMode,
  onStartReview,
  onCancel,
}: ReviewSetupCardProps) {
  const effectiveDepth = ENGINE_PRESETS[preset === 'custom' ? 'standard' : preset].depth;
  const estimate = estimateReviewTime({
    plyCount,
    preset,
    engineVariant,
    isMultiThreaded,
    analysisMode,
  });

  return (
    <Card className="space-y-6 bg-[#21201d] p-8">
      <div className="flex items-center justify-between border-b border-borderSubtle pb-4">
        <div className="flex items-center gap-3">
          <Cpu className="h-6 w-6 text-accentPrimary" />
          <span className="text-xl font-bold text-white">Configure Game Review</span>
        </div>
        <span className="font-mono text-sm text-textSecondary">{plyCount} plies</span>
      </div>

      {onChangeBackend && (
        <div className="flex flex-wrap items-center gap-3">
          <label className="space-y-1 text-sm text-textSecondary">
            <span className="block">Execution engine</span>
            <select className="rounded border border-borderSubtle bg-surface p-2 text-white"
              value={backend} onChange={(event) => onChangeBackend(event.target.value as EngineBackend)}>
              <option value="wasm">Browser WASM</option>
              <option value="native" disabled={!nativeAvailable}>Native Stockfish (local)</option>
            </select>
          </label>
          {backend === 'native' && (
            <label className="space-y-1 text-sm text-textSecondary">
              <span className="block">Native pool budget</span>
              <select className="rounded border border-borderSubtle bg-surface p-2 text-white"
                value={powerMode === 'maximum' ? 'performance' : powerMode}
                onChange={(event) => onChangePowerMode?.(event.target.value as EnginePowerMode)}>
                <option value="eco">Eco (up to 2 workers)</option>
                <option value="balanced">Balanced (up to 4 workers)</option>
                <option value="performance">Performance (up to 8 workers)</option>
              </select>
            </label>
          )}
        </div>
      )}

      {/* Engine Model Selector */}
      <div className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-textSecondary">
          {backend === 'native' ? 'WASM fallback model' : 'Stockfish Model'}
        </div>
        <div className="grid grid-cols-2 gap-3.5">
          <button
            type="button"
            onClick={() => onChangeEngineVariant('lite')}
            className={cn(
              'rounded-control border p-4 text-left transition-colors',
              engineVariant === 'lite'
                ? 'border-accentPrimary bg-accentPrimary/15 text-white'
                : 'border-borderSubtle bg-[#262522] text-textSecondary hover:text-white'
            )}
          >
            <div className="flex items-center justify-between text-base font-bold">
              <span>SF 19 Lite</span>
              <Zap className="h-5 w-5 text-accentPrimary" />
            </div>
            <div className="mt-1 text-sm text-textSecondary">1.6 MB • Fast</div>
          </button>

          <button
            type="button"
            onClick={() => onChangeEngineVariant('full')}
            className={cn(
              'rounded-control border p-4 text-left transition-colors',
              engineVariant === 'full'
                ? 'border-accentPrimary bg-accentPrimary/15 text-white'
                : 'border-borderSubtle bg-[#262522] text-textSecondary hover:text-white'
            )}
          >
            <div className="flex items-center justify-between text-base font-bold">
              <span>SF 19 Full</span>
              <Cpu className="h-5 w-5 text-[#f0c15c]" />
            </div>
            <div className="mt-1 text-sm text-textSecondary">94.5 MB • Max Accuracy</div>
          </button>
        </div>
      </div>

      {/* Depth Preset Selector */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-semibold uppercase tracking-wide text-textSecondary">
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
        <div className="grid grid-cols-2 gap-2.5">
          {PRESET_ORDER.map((key) => {
            const cfg = ENGINE_PRESETS[key];
            const active = preset === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => onChangePreset(key)}
                className={cn(
                  'flex items-center justify-between rounded-control border px-4 py-3 text-base transition-colors',
                  active
                    ? 'border-accentPrimary bg-accentPrimary/15 font-semibold text-white'
                    : 'border-borderSubtle bg-[#262522] text-textSecondary hover:text-white'
                )}
              >
                <span>{cfg.label}</span>
                <span className="font-mono text-sm">d={cfg.depth}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Strategy Toggle (Opt-in Adaptive Two-Pass) */}
      {onChangeAnalysisMode && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-textSecondary">
            <span>Review Strategy</span>
            {effectiveDepth < ADAPTIVE_ANALYSIS_DEFAULTS.MIN_TARGET_DEPTH_FOR_TWO_PASS && (
              <span className="font-normal normal-case text-[11px]">
                Quick preset already runs at Pass 1 depth
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => onChangeAnalysisMode('fixed')}
              className={cn(
                'rounded-control border px-3.5 py-2.5 text-left transition-colors',
                analysisMode === 'fixed'
                  ? 'border-accentPrimary bg-accentPrimary/15 text-white'
                  : 'border-borderSubtle bg-[#262522] text-textSecondary hover:text-white'
              )}
            >
              <div className="text-sm font-semibold">Fixed Depth (Default)</div>
              <div className="text-[11px] text-textSecondary">Every position at d={effectiveDepth}</div>
            </button>

            <button
              type="button"
              onClick={() => onChangeAnalysisMode('adaptive')}
              className={cn(
                'rounded-control border px-3.5 py-2.5 text-left transition-colors',
                analysisMode === 'adaptive'
                  ? 'border-accentPrimary bg-accentPrimary/15 text-white'
                  : 'border-borderSubtle bg-[#262522] text-textSecondary hover:text-white'
              )}
            >
              <div className="flex items-center gap-1.5 text-sm font-semibold">
                <span>Adaptive Two-Pass</span>
                <Sparkles className="h-3.5 w-3.5 text-accentPrimary" />
              </div>
              <div className="text-[11px] text-textSecondary">
                Pass 1 d={ADAPTIVE_ANALYSIS_DEFAULTS.PASS1_DEPTH} • Pass 2 verify d={effectiveDepth}
              </div>
            </button>
          </div>
        </div>
      )}

      {/* Expected Time Banner */}
      <div className="flex items-center justify-between rounded-control border border-borderSubtle bg-[#262522] px-4 py-3 text-base">
        <span className="flex items-center gap-2 text-textSecondary">
          <Clock className="h-5 w-5 text-accentPrimary" />
          <span>Estimated Time</span>
        </span>
        <span className="font-mono font-bold text-white tabular-nums">
          {backend === 'native' ? 'Depends on available pool' : estimate.label}
        </span>
      </div>

      <div className="flex items-center gap-3">
        <Button className="flex-1 py-3.5 text-base font-bold" onClick={onStartReview}>
          <Play className="h-5 w-5" />
          <span>Start Game Review</span>
        </Button>
        {onRestore && (
          <Button variant="ghost" size="sm" onClick={onRestore}>Restore saved review</Button>
        )}
        {hasExistingReview && onCancel && (
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </Card>
  );
}
