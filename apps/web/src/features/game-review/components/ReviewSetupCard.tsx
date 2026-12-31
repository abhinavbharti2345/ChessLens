import { useEffect, useRef, useState } from 'react';
import { Clock, Cpu, Info, Play, Sparkles, X, Zap } from 'lucide-react';
import { Link } from 'react-router-dom';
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
  const presetConfig = ENGINE_PRESETS[preset === 'custom' ? 'standard' : preset];
  const effectiveDepth = presetConfig.depth;
  const reviewMultipv = Math.min(presetConfig.multipv, 2);
  const pass1Depth = ADAPTIVE_ANALYSIS_DEFAULTS.PASS1_DEPTH;
  const pass1Multipv = ADAPTIVE_ANALYSIS_DEFAULTS.PASS1_MULTIPV;
  const minTwoPassDepth = ADAPTIVE_ANALYSIS_DEFAULTS.MIN_TARGET_DEPTH_FOR_TWO_PASS;
  const isTwoPassActive = effectiveDepth >= minTwoPassDepth;

  const [openStrategyInfo, setOpenStrategyInfo] = useState<'fixed' | 'adaptive' | null>(null);
  const strategyContainerRef = useRef<HTMLDivElement | null>(null);
  const fixedInfoBtnRef = useRef<HTMLButtonElement | null>(null);
  const adaptiveInfoBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!openStrategyInfo) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (
        strategyContainerRef.current &&
        event.target instanceof Node &&
        !strategyContainerRef.current.contains(event.target)
      ) {
        setOpenStrategyInfo(null);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        const trigger =
          openStrategyInfo === 'fixed' ? fixedInfoBtnRef.current : adaptiveInfoBtnRef.current;
        setOpenStrategyInfo(null);
        trigger?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openStrategyInfo]);

  const closeStrategyInfo = () => {
    const trigger =
      openStrategyInfo === 'fixed' ? fixedInfoBtnRef.current : adaptiveInfoBtnRef.current;
    setOpenStrategyInfo(null);
    trigger?.focus();
  };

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
          <div
            ref={strategyContainerRef}
            className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
          >
            {/* Fixed Depth Option */}
            <div
              className={cn(
                'relative flex items-start justify-between gap-2 rounded-control border px-3.5 py-2.5 transition-colors',
                analysisMode === 'fixed'
                  ? 'border-accentPrimary bg-accentPrimary/15 text-white'
                  : 'border-borderSubtle bg-[#262522] text-textSecondary hover:text-white'
              )}
            >
              <button
                type="button"
                aria-pressed={analysisMode === 'fixed'}
                onClick={() => onChangeAnalysisMode('fixed')}
                className="flex-1 rounded-sm text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accentPrimary"
              >
                <div className="text-sm font-semibold">Fixed Depth (Default)</div>
                <div className="text-[11px] text-textSecondary">
                  Every position at d={effectiveDepth}
                </div>
              </button>

              <button
                ref={fixedInfoBtnRef}
                type="button"
                aria-label="Info about Fixed Depth strategy"
                aria-expanded={openStrategyInfo === 'fixed'}
                aria-controls="strategy-info-fixed"
                onClick={(event) => {
                  event.stopPropagation();
                  setOpenStrategyInfo((current) => (current === 'fixed' ? null : 'fixed'));
                }}
                className={cn(
                  'mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accentPrimary',
                  openStrategyInfo === 'fixed'
                    ? 'bg-white/15 text-white'
                    : 'text-textSecondary hover:bg-white/10 hover:text-white'
                )}
              >
                <Info className="h-4 w-4" aria-hidden="true" />
              </button>

              {openStrategyInfo === 'fixed' && (
                <div
                  id="strategy-info-fixed"
                  role="dialog"
                  aria-label="Fixed Depth review strategy details"
                  className="absolute left-0 top-full z-40 mt-2 w-full rounded-control border border-borderSubtle bg-[#181715] p-3.5 text-xs leading-relaxed text-textPrimary shadow-xl sm:w-80"
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="font-semibold text-white">Fixed Depth (Default)</span>
                    <button
                      type="button"
                      aria-label="Close Fixed Depth info"
                      onClick={closeStrategyInfo}
                      className="rounded p-0.5 text-textSecondary hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-accentPrimary"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <dl className="space-y-2 text-[11px] text-textSecondary">
                    <div>
                      <dt className="font-semibold text-white">How it works</dt>
                      <dd>
                        Evaluates every required non-book, non-forced position once at the selected
                        target depth.
                      </dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-white">Trade-offs</dt>
                      <dd>
                        Consistent depth across the entire game makes evaluations predictable to
                        compare. Quiet positions use the same depth as tactical ones, so higher
                        presets take longer.
                      </dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-white">When to use</dt>
                      <dd>Best default for repeatable reviews and comparing different games.</dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-white">Configured depth</dt>
                      <dd className="font-mono text-textPrimary">
                        1 pass · d={effectiveDepth} · MultiPV {reviewMultipv}
                      </dd>
                    </div>
                  </dl>
                  <Link
                    to="/guide#strategy-fixed"
                    onClick={() => setOpenStrategyInfo(null)}
                    className="mt-3 inline-flex items-center text-[11px] font-medium text-accentSecondary hover:text-white hover:underline focus:outline-none focus-visible:underline"
                  >
                    Read more in Guide →
                  </Link>
                </div>
              )}
            </div>

            {/* Adaptive Two-Pass Option */}
            <div
              className={cn(
                'relative flex items-start justify-between gap-2 rounded-control border px-3.5 py-2.5 transition-colors',
                analysisMode === 'adaptive'
                  ? 'border-accentPrimary bg-accentPrimary/15 text-white'
                  : 'border-borderSubtle bg-[#262522] text-textSecondary hover:text-white'
              )}
            >
              <button
                type="button"
                aria-pressed={analysisMode === 'adaptive'}
                onClick={() => onChangeAnalysisMode('adaptive')}
                className="flex-1 rounded-sm text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accentPrimary"
              >
                <div className="flex items-center gap-1.5 text-sm font-semibold">
                  <span>Adaptive Two-Pass</span>
                  <Sparkles className="h-3.5 w-3.5 text-accentPrimary" />
                </div>
                <div className="text-[11px] text-textSecondary">
                  Pass 1 d={pass1Depth} • Pass 2 verify d={effectiveDepth}
                </div>
              </button>

              <button
                ref={adaptiveInfoBtnRef}
                type="button"
                aria-label="Info about Adaptive Two-Pass strategy"
                aria-expanded={openStrategyInfo === 'adaptive'}
                aria-controls="strategy-info-adaptive"
                onClick={(event) => {
                  event.stopPropagation();
                  setOpenStrategyInfo((current) => (current === 'adaptive' ? null : 'adaptive'));
                }}
                className={cn(
                  'mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accentPrimary',
                  openStrategyInfo === 'adaptive'
                    ? 'bg-white/15 text-white'
                    : 'text-textSecondary hover:bg-white/10 hover:text-white'
                )}
              >
                <Info className="h-4 w-4" aria-hidden="true" />
              </button>

              {openStrategyInfo === 'adaptive' && (
                <div
                  id="strategy-info-adaptive"
                  role="dialog"
                  aria-label="Adaptive Two-Pass review strategy details"
                  className="absolute left-0 top-full z-40 mt-2 w-full rounded-control border border-borderSubtle bg-[#181715] p-3.5 text-xs leading-relaxed text-textPrimary shadow-xl sm:left-auto sm:right-0 sm:w-[22rem]"
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="font-semibold text-white">Adaptive Two-Pass</span>
                    <button
                      type="button"
                      aria-label="Close Adaptive Two-Pass info"
                      onClick={closeStrategyInfo}
                      className="rounded p-0.5 text-textSecondary hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-accentPrimary"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <dl className="space-y-2 text-[11px] text-textSecondary">
                    <div>
                      <dt className="font-semibold text-white">How it works</dt>
                      <dd>
                        Pass 1 scans required positions first, then Pass 2 re-evaluates flagged
                        critical positions (blunders, sacrifices, missed mates, tactical instability,
                        and close thresholds) at your target depth.
                      </dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-white">Trade-offs</dt>
                      <dd>
                        Can reduce search work on quiet games, while sharp games trigger more Pass 2
                        verification. Runtime varies with game complexity, and unflagged quiet moves
                        stay at Pass 1 depth.
                      </dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-white">When to use</dt>
                      <dd>
                        Opt in on longer Standard, Deep, or Maximum reviews to focus deeper search
                        effort on critical moments.
                      </dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-white">Configured depths</dt>
                      <dd className="font-mono text-textPrimary">
                        {isTwoPassActive
                          ? `Pass 1 d=${pass1Depth} (MultiPV ${pass1Multipv}) · Pass 2 d=${effectiveDepth} (MultiPV ${reviewMultipv})`
                          : `Pass 1 d=${pass1Depth} (MultiPV ${pass1Multipv}) only (Quick < d=${minTwoPassDepth})`}
                      </dd>
                    </div>
                  </dl>
                  <Link
                    to="/guide#strategy-adaptive"
                    onClick={() => setOpenStrategyInfo(null)}
                    className="mt-3 inline-flex items-center text-[11px] font-medium text-accentSecondary hover:text-white hover:underline focus:outline-none focus-visible:underline"
                  >
                    Read more in Guide →
                  </Link>
                </div>
              )}
            </div>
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
