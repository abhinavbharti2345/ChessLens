import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bot,
  Cpu,
  Flag,
  FlipVertical2,
  Play,
  RotateCcw,
  SearchCode,
  Shuffle,
  Undo2,
} from 'lucide-react';
import type { Side } from '@chesslens/shared-types';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import {
  ChessboardPanel,
  MoveList,
  useBoardStore,
  useResponsiveBoardSize,
} from '@/features/chessboard';
import { BOT_ELO_PRESETS, usePlayBotStore } from '@/features/play-bot';
import { cn } from '@/utils/cn';

export function PlayPage() {
  const navigate = useNavigate();
  const [sideChoice, setSideChoice] = useState<Side | 'random'>('w');
  const { boardAreaRef, boardSize } = useResponsiveBoardSize({
    reservedWidth: 16,
    reservedHeight: 88,
  });

  const { flipBoard, resetBoard } = useBoardStore();
  const {
    status,
    playerSide,
    targetElo,
    isBotThinking,
    result,
    resultReason,
    savedGameId,
    error,
    setTargetElo,
    startMatch,
    handlePlayerMove,
    takeback,
    resign,
    resetToSetup,
  } = usePlayBotStore();

  useEffect(() => {
    if (status === 'setup') {
      resetBoard();
    }
  }, [status, resetBoard]);

  const botName = `Stockfish 19 Lite (${targetElo})`;
  const topPlayer =
    playerSide === 'w'
      ? { name: botName, isBot: true, color: 'b' as const }
      : { name: 'You', isBot: false, color: 'w' as const };
  const bottomPlayer =
    playerSide === 'w'
      ? { name: 'You', isBot: false, color: 'w' as const }
      : { name: botName, isBot: true, color: 'b' as const };

  return (
    <div className="grid gap-3 lg:h-[calc(100vh-1rem)] lg:grid-cols-[minmax(0,1fr)_420px]">
      {/* Center Board Workspace */}
      <div ref={boardAreaRef} className="flex min-w-0 items-center justify-center">
        <div className="flex flex-col gap-1.5" style={{ width: boardSize }}>
          {/* Top Player */}
          <div className="flex items-center justify-between px-0.5 py-0.5 text-xs">
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  'inline-flex h-6 w-6 items-center justify-center rounded-[3px] border text-[11px] font-bold',
                  topPlayer.color === 'w'
                    ? 'bg-[#ffffff] text-[#262522] border-borderSubtle'
                    : 'bg-[#403d39] text-white border-[#57544f]'
                )}
              >
                {topPlayer.isBot ? <Bot className="h-3.5 w-3.5" /> : 'Y'}
              </span>
              <span className="font-semibold text-white">{topPlayer.name}</span>
            </div>
            {status === 'playing' && isBotThinking && topPlayer.isBot && (
              <span className="font-mono text-[11px] text-accentPrimary animate-pulse">
                Thinking...
              </span>
            )}
          </div>

          <ChessboardPanel
            boardWidth={boardSize}
            showControlsBar={false}
            onMoveAttempt={status === 'playing' ? handlePlayerMove : () => false}
          />

          {/* Bottom Player */}
          <div className="flex items-center justify-between px-0.5 py-0.5 text-xs">
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  'inline-flex h-6 w-6 items-center justify-center rounded-[3px] border text-[11px] font-bold',
                  bottomPlayer.color === 'w'
                    ? 'bg-[#ffffff] text-[#262522] border-borderSubtle'
                    : 'bg-[#403d39] text-white border-[#57544f]'
                )}
              >
                {bottomPlayer.isBot ? <Bot className="h-3.5 w-3.5" /> : 'Y'}
              </span>
              <span className="font-semibold text-white">{bottomPlayer.name}</span>
            </div>
            {status === 'playing' && isBotThinking && bottomPlayer.isBot && (
              <span className="font-mono text-[11px] text-accentPrimary animate-pulse">
                Thinking...
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Right Panel */}
      <div className="flex min-h-0 flex-col justify-between rounded-card border border-borderSubtle bg-surface overflow-hidden">
        <div className="shrink-0 border-b border-borderSubtle bg-[#21201d] px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-accentPrimary" />
            <h1
              className="text-sm font-bold text-white"
              style={{ fontFamily: 'Montserrat, Inter, sans-serif' }}
            >
              Play vs Stockfish
            </h1>
          </div>
          <span className="font-mono text-[11px] text-textSecondary">Elo {targetElo}</span>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-3">
          {status === 'setup' && (
            <Card className="space-y-4 bg-[#21201d]">
              {/* Side Selector */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-textSecondary">
                  Play As
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'w', label: 'White' },
                      { id: 'random', label: 'Random' },
                      { id: 'b', label: 'Black' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSideChoice(opt.id)}
                      className={cn(
                        'flex items-center justify-center gap-1.5 rounded-control border py-2 text-xs font-semibold transition-colors',
                        sideChoice === opt.id
                          ? 'border-accentPrimary bg-accentPrimary/15 text-white'
                          : 'border-borderSubtle bg-[#262522] text-textSecondary hover:text-white'
                      )}
                    >
                      {opt.id === 'random' && <Shuffle className="h-3.5 w-3.5" />}
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Elo Presets */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-textSecondary">
                    Bot Difficulty (Elo)
                  </span>
                  <span className="font-mono text-xs font-bold text-accentPrimary">
                    {targetElo}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {BOT_ELO_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setTargetElo(preset.elo)}
                      className={cn(
                        'rounded-control border p-2 text-left transition-colors',
                        targetElo === preset.elo
                          ? 'border-accentPrimary bg-accentPrimary/15 text-white'
                          : 'border-borderSubtle bg-[#262522] text-textSecondary hover:text-white'
                      )}
                    >
                      <div className="flex items-center justify-between text-xs font-bold">
                        <span>{preset.label}</span>
                        <span className="font-mono text-[11px] text-accentPrimary">
                          {preset.elo}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-[10px] text-textSecondary">
                        {preset.description}
                      </div>
                    </button>
                  ))}
                </div>

                <div className="pt-2">
                  <input
                    aria-label="Custom Elo slider"
                    type="range"
                    min={400}
                    max={3200}
                    step={50}
                    value={targetElo}
                    onChange={(e) => setTargetElo(Number(e.target.value))}
                    className="w-full accent-accentPrimary"
                  />
                  <div className="flex justify-between font-mono text-[10px] text-textSecondary">
                    <span>400</span>
                    <span>1400</span>
                    <span>2400</span>
                    <span>3200+</span>
                  </div>
                </div>
              </div>

              <Button
                className="w-full"
                onClick={() => startMatch(sideChoice, targetElo)}
              >
                <Play className="h-4 w-4" />
                <span>Start Match</span>
              </Button>
            </Card>
          )}

          {status !== 'setup' && (
            <div className="flex h-full flex-col gap-3">
              {status === 'finished' && (
                <Card className="space-y-3 border-accentPrimary/40 bg-[#21201d]">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-white">Game Over</span>
                    <span className="rounded-control bg-elevated px-2 py-0.5 font-mono text-xs font-bold text-white">
                      {result}
                    </span>
                  </div>
                  <p className="text-xs text-textSecondary">{resultReason}</p>
                  <div className="flex flex-wrap gap-2">
                    {savedGameId !== null && (
                      <Button
                        size="sm"
                        className="flex-1"
                        onClick={() => navigate(`/review/${savedGameId}`)}
                      >
                        <SearchCode className="h-3.5 w-3.5" />
                        <span>Review This Game</span>
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => startMatch(sideChoice, targetElo)}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Rematch</span>
                    </Button>
                  </div>
                </Card>
              )}

              {error && <p className="text-xs text-classification-blunder">{error}</p>}

              <MoveList />
            </div>
          )}
        </div>

        {/* Bottom Match Controls */}
        <div className="shrink-0 border-t border-borderSubtle bg-[#21201d] p-2.5 flex items-center justify-between gap-2">
          <Button size="sm" variant="ghost" onClick={flipBoard} title="Flip board">
            <FlipVertical2 className="h-4 w-4" />
            <span>Flip</span>
          </Button>

          {status === 'playing' ? (
            <div className="flex items-center gap-1.5">
              <Button size="sm" variant="secondary" onClick={takeback}>
                <Undo2 className="h-3.5 w-3.5" />
                <span>Takeback</span>
              </Button>
              <Button size="sm" variant="ghost" onClick={resign} className="text-[#e04f4c]">
                <Flag className="h-3.5 w-3.5" />
                <span>Resign</span>
              </Button>
            </div>
          ) : (
            status === 'finished' && (
              <Button size="sm" variant="secondary" onClick={resetToSetup}>
                <span>Change Elo</span>
              </Button>
            )
          )}
        </div>
      </div>
    </div>
  );
}
