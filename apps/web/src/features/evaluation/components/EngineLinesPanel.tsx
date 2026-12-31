import { Cpu, Pause, Play } from 'lucide-react';
import { formatEngineScore } from '@chesslens/engine-core';
import { Button } from '@/components/ui/Button';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { cn } from '@/utils/cn';
import { useEngineStore } from '../store/useEngineStore';

export function EngineLinesPanel({ hideLines = false }: { hideLines?: boolean }) {
  const { status, liveLines, currentEval, error, autoAnalyze, setAutoAnalyze } =
    useEngineStore();
  const { depth: targetDepth, engineVariant } = useSettingsStore();
  const source = status === 'analyzing' ? undefined : currentEval?.source;
  const engineLabel = source === 'native'
    ? 'Native Stockfish'
    : source ? `Stockfish WASM ${engineVariant === 'lite' ? 'Lite' : 'Full'}` : 'Stockfish';

  const displayDepth = liveLines[0]?.depth ?? currentEval?.depth ?? 0;
  const topScore = liveLines[0]?.score ?? currentEval?.lines[0]?.score;
  const isCheckmate = Boolean(topScore?.type === 'mate' && topScore.isCheckmate);
  const isTerminalStalemate =
    !isCheckmate &&
    status !== 'analyzing' &&
    status !== 'initializing' &&
    liveLines.length === 1 &&
    liveLines[0]?.depth === 0 &&
    liveLines[0]?.pvUci.length === 0 &&
    topScore?.type === 'cp' &&
    topScore.value === 0;
  const isTerminal = isCheckmate || isTerminalStalemate;
  const terminalLabel = isCheckmate
    ? topScore!.value > 0
      ? 'Checkmate — White wins (1-0)'
      : 'Checkmate — Black wins (0-1)'
    : 'Stalemate — Draw (½-½)';

  return (
    <div className="space-y-2 rounded-control border border-borderSubtle bg-[#21201d] p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <Cpu className="h-3.5 w-3.5 text-accentPrimary" />
          <span className="font-semibold text-white">Analysis</span>
          <span className="text-[11px] text-textSecondary font-mono">
            {isTerminal
              ? `terminal | ${engineLabel}`
              : `depth=${status === 'analyzing' ? `${displayDepth}/${targetDepth}` : displayDepth || targetDepth} | ${engineLabel}`}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {source === 'wasm-st' && !isTerminal && <span className="text-[10px] font-mono text-textSecondary">1T</span>}
          <Button
            size="sm"
            variant="ghost"
            className="h-6 w-6 p-0"
            onClick={() => setAutoAnalyze(!autoAnalyze)}
            aria-label={autoAnalyze ? 'Pause engine' : 'Resume engine'}
          >
            {autoAnalyze ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
          </Button>
        </div>
      </div>

      {error && <p className="text-xs text-classification-blunder">{error}</p>}

      {hideLines ? (
        <p className="text-xs italic text-textSecondary">
          Engine lines hidden during Hint Mode (advance to Reveal to view).
        </p>
      ) : isTerminal ? (
        <div className="flex items-center gap-2 rounded-[3px] border border-borderSubtle/60 bg-[#262522] px-2 py-1.5 text-xs">
          <span className="shrink-0 rounded-[3px] bg-[#403d39] px-1.5 py-0.5 font-mono text-[11px] font-bold text-white tabular-nums">
            {isCheckmate ? (topScore!.value > 0 ? '1-0' : '0-1') : '½-½'}
          </span>
          <span className="text-textPrimary">{terminalLabel}</span>
        </div>
      ) : liveLines.length === 0 ? (
        <p className="text-xs text-textSecondary">
          {status === 'initializing'
            ? 'Loading Stockfish 19 WASM...'
            : autoAnalyze
              ? 'Evaluating position...'
              : 'Engine paused.'}
        </p>
      ) : (
        <div className="divide-y divide-borderSubtle/50">
          {liveLines.slice(0, 3).map((line) => {
            const isPositive =
              line.score.type === 'mate' ? line.score.value > 0 : line.score.value >= 0;
            const isBest = line.multipv === 1;
            return (
              <div
                key={line.multipv}
                className={cn(
                  'flex items-center gap-2 py-1.5 text-xs',
                  isBest && 'border-l-2 border-accentPrimary pl-1.5'
                )}
              >
                <span
                  className={cn(
                    'w-12 shrink-0 rounded-[3px] px-1.5 py-0.5 text-center font-mono text-[11px] font-bold tabular-nums',
                    isPositive ? 'bg-[#ffffff] text-[#262522]' : 'bg-[#403d39] text-[#ffffff]'
                  )}
                >
                  {formatEngineScore(line.score)}
                </span>
                {isBest && (
                  <span className="shrink-0 rounded bg-accentPrimary/20 px-1 py-0.5 text-[9px] font-bold uppercase text-accentSecondary">
                    Best
                  </span>
                )}
                <span className="truncate font-mono text-[12px] text-[#e5e4e0]">
                  {line.pvSan.length > 0 ? line.pvSan.join(' ') : line.pvUci.slice(0, 6).join(' ')}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
