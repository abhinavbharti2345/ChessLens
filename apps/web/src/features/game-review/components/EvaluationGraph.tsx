import { useMemo } from 'react';
import {
  Area,
  AreaChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  YAxis,
} from 'recharts';
import { scoreToCentipawnEquiv } from '@chesslens/analysis-core';
import { formatEngineScore } from '@chesslens/engine-core';
import type { AnalyzedPly } from '@chesslens/shared-types';
import { Card } from '@/components/ui/Card';

interface EvaluationGraphProps {
  plies: AnalyzedPly[];
  currentPly: number;
  onSelectPly: (ply: number) => void;
}

export function EvaluationGraph({ plies, currentPly, onSelectPly }: EvaluationGraphProps) {
  const data = useMemo(
    () =>
      plies.map((p) => {
        const cp = scoreToCentipawnEquiv(p.evalAfter);
        return {
          ply: p.ply,
          label: `${p.moveNumber}${p.side === 'w' ? '.' : '...'} ${p.san}`,
          evalClamped: Math.max(-1000, Math.min(1000, cp)),
          evalText: formatEngineScore(p.evalAfter),
          isCarriedForward: p.evalOrigin === 'carried_forward',
        };
      }),
    [plies]
  );

  if (data.length === 0) return null;

  return (
    <Card className="p-3">
      <div className="mb-1.5 flex items-center justify-between text-xs text-textSecondary">
        <span className="font-medium">Evaluation Graph</span>
        <span>Click any move to jump</span>
      </div>
      <div className="h-28 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={data}
            onClick={(state) => {
              const payload = state?.activePayload?.[0]?.payload as { ply?: number } | undefined;
              if (payload?.ply !== undefined) {
                onSelectPly(payload.ply);
              }
            }}
          >
            <YAxis domain={[-1000, 1000]} hide />
            <ReferenceLine y={0} stroke="#334155" strokeDasharray="3 3" />
            {currentPly > 0 && (
              <ReferenceLine x={currentPly - 1} stroke="#38bdf8" strokeWidth={1.5} />
            )}
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const item = payload[0]?.payload as (typeof data)[number] | undefined;
                if (!item) return null;
                return (
                  <div className="rounded border border-borderSubtle bg-elevated px-2 py-1 text-xs shadow">
                    <div className="font-mono font-semibold text-textPrimary">{item.label}</div>
                    <div className="font-mono text-accentPrimary">{item.evalText}</div>
                    {item.isCarriedForward && (
                      <div className="text-[10px] text-textSecondary">
                        Carried forward (forced move)
                      </div>
                    )}
                  </div>
                );
              }}
            />
            <Area
              type="monotone"
              dataKey="evalClamped"
              baseValue={0}
              stroke="#38bdf8"
              strokeWidth={1.5}
              fill="#38bdf8"
              fillOpacity={0.18}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}
