import { useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Cpu, RotateCcw, SearchCode } from 'lucide-react';
import { isValidFen } from '@chesslens/chess-core';
import { Button } from '@/components/ui/Button';
import {
  BoardPlaybackControls,
  ChessboardPanel,
  MoveList,
  useBoardStore,
  useResponsiveBoardSize,
} from '@/features/chessboard';
import { EngineLinesPanel, EvaluationBar, useEngineStore } from '@/features/evaluation';

export function AnalysisBoardPage() {
  const [searchParams] = useSearchParams();
  const fenParam = searchParams.get('fen');
  const { loadFen, resetBoard, orientation, getCurrentFen } = useBoardStore();
  const { liveLines, currentEval, analyzeFen, stopAnalysis } = useEngineStore();
  const { boardAreaRef, boardSize } = useResponsiveBoardSize({
    reservedWidth: 40,
    reservedHeight: 24,
  });

  useEffect(() => {
    if (fenParam && isValidFen(fenParam)) {
      loadFen(fenParam);
    } else {
      resetBoard();
    }
    return () => stopAnalysis();
  }, [fenParam, loadFen, resetBoard, stopAnalysis]);

  const currentFen = getCurrentFen();

  useEffect(() => {
    void analyzeFen(currentFen);
  }, [currentFen, analyzeFen]);

  const topScore = liveLines[0]?.score ?? currentEval?.lines[0]?.score ?? null;

  return (
    <div className="grid gap-3 lg:h-[calc(100vh-1rem)] lg:grid-cols-[minmax(0,1fr)_440px]">
      <div ref={boardAreaRef} className="flex min-w-0 items-center justify-center">
        <div className="flex items-stretch gap-2">
          <EvaluationBar score={topScore} orientation={orientation} />
          <ChessboardPanel boardWidth={boardSize} showControlsBar={false} />
        </div>
      </div>

      <div className="flex min-h-0 flex-col justify-between gap-2.5 rounded-card border border-borderSubtle bg-surface p-3 overflow-hidden">
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="flex shrink-0 items-center justify-between border-b border-borderSubtle pb-2">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-accentPrimary" />
              <h1
                className="text-sm font-bold text-white"
                style={{ fontFamily: 'Montserrat, Inter, sans-serif' }}
              >
                Analysis
              </h1>
            </div>
            <Button size="sm" variant="ghost" onClick={resetBoard}>
              <RotateCcw className="h-3.5 w-3.5" />
              <span>New</span>
            </Button>
          </div>

          <div className="shrink-0 space-y-2">
            <EngineLinesPanel />

            <div className="rounded-control border border-borderSubtle bg-[#21201d] px-2.5 py-1.5 font-mono text-[11px] text-textSecondary break-all">
              {currentFen}
            </div>
          </div>

          <MoveList />
        </div>

        <div className="space-y-2 pt-1">
          <BoardPlaybackControls />
          <div className="flex items-center justify-between px-1 text-xs text-textSecondary">
            <Link to="/import" className="hover:text-white">
              Import PGN / FEN
            </Link>
            <Link to="/review" className="inline-flex items-center gap-1 hover:text-white">
              <SearchCode className="h-3.5 w-3.5" />
              <span>Game Review</span>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
