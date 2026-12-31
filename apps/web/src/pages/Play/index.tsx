import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bot,
  Clock,
  Cpu,
  Flag,
  Flame,
  FlipVertical2,
  LogOut,
  Play,
  RotateCcw,
  SearchCode,
  Shuffle,
  Timer,
  Undo2,
  Zap,
} from 'lucide-react';
import type { Side } from '@chesslens/shared-types';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { nativeReviewAvailable } from '@/features/evaluation';
import {
  ChessboardPanel,
  MoveList,
  useBoardStore,
  useResponsiveBoardSize,
} from '@/features/chessboard';
import {
  BOT_ELO_PRESETS,
  BOT_PERSONALITIES,
  BOT_THINKING_SPEEDS,
  BOT_TIME_CONTROLS,
  formatClockMs,
  usePlayBotStore,
} from '@/features/play-bot';
import { cn } from '@/utils/cn';

export function PlayPage() {
  const navigate = useNavigate();
  const [sideChoice, setSideChoice] = useState<Side | 'random'>('w');
  const [nativeAvailable, setNativeAvailable] = useState(false);
  const { boardAreaRef, boardSize } = useResponsiveBoardSize({
    reservedWidth: 16,
    reservedHeight: 88,
  });

  const { flipBoard, resetBoard } = useBoardStore();
  const {
    status,
    backend,
    activeBackend,
    fallbackReason,
    setBackend,
    playerSide,
    targetElo,
    timeControlId,
    personality,
    thinkingSpeed,
    whiteTimeMs,
    blackTimeMs,
    activeClockSide,
    isBotThinking,
    result,
    resultReason,
    savedGameId,
    error,
    setTargetElo,
    setTimeControl,
    setPersonality,
    setThinkingSpeed,
    startMatch,
    tickClock,
    handlePlayerMove,
    takeback,
    resign,
    resetToSetup,
  } = usePlayBotStore();

  useEffect(() => {
    const controller = new AbortController();
    void nativeReviewAvailable(controller.signal).then(available => {
      if (!controller.signal.aborted) setNativeAvailable(available);
    });
    window.addEventListener('pagehide', resetToSetup);
    return () => {
      controller.abort();
      window.removeEventListener('pagehide', resetToSetup);
      resetToSetup();
    };
  }, [resetToSetup]);

  useEffect(() => {
    if (status === 'setup') {
      resetBoard();
    }
  }, [status, resetBoard]);

  useEffect(() => {
    if (status !== 'playing' || !activeClockSide) return;
    const id = window.setInterval(() => tickClock(), 200);
    return () => window.clearInterval(id);
  }, [status, activeClockSide, tickClock]);

  const botName = `Stockfish 19 ${activeBackend === 'native' ? 'Native' : 'Lite'} (${targetElo})`;
  const topPlayer =
    playerSide === 'w'
      ? { name: botName, isBot: true, color: 'b' as const }
      : { name: 'You', isBot: false, color: 'w' as const };
  const bottomPlayer =
    playerSide === 'w'
      ? { name: 'You', isBot: false, color: 'w' as const }
      : { name: botName, isBot: true, color: 'b' as const };

  const topClockMs = topPlayer.color === 'w' ? whiteTimeMs : blackTimeMs;
  const bottomClockMs = bottomPlayer.color === 'w' ? whiteTimeMs : blackTimeMs;
  const topClockActive = status === 'playing' && activeClockSide === topPlayer.color;
  const bottomClockActive = status === 'playing' && activeClockSide === bottomPlayer.color;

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
              {status === 'playing' && isBotThinking && topPlayer.isBot && (
                <span className="font-mono text-[11px] text-accentPrimary animate-pulse">
                  Thinking...
                </span>
              )}
            </div>
            {topClockMs !== null && (
              <span
                className={cn(
                  'rounded-control px-2.5 py-1 font-mono text-sm font-bold tabular-nums',
                  topClockMs < 20_000 && topClockActive
                    ? 'bg-[#ca3431] text-white'
                    : topClockActive
                      ? 'bg-[#ffffff] text-[#21201d]'
                      : 'bg-[#262522] text-textSecondary'
                )}
              >
                {formatClockMs(topClockMs)}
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
              {status === 'playing' && isBotThinking && bottomPlayer.isBot && (
                <span className="font-mono text-[11px] text-accentPrimary animate-pulse">
                  Thinking...
                </span>
              )}
            </div>
            {bottomClockMs !== null && (
              <span
                className={cn(
                  'rounded-control px-2.5 py-1 font-mono text-sm font-bold tabular-nums',
                  bottomClockMs < 20_000 && bottomClockActive
                    ? 'bg-[#ca3431] text-white'
                    : bottomClockActive
                      ? 'bg-[#ffffff] text-[#21201d]'
                      : 'bg-[#262522] text-textSecondary'
                )}
              >
                {formatClockMs(bottomClockMs)}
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
          <span className="font-mono text-[11px] text-textSecondary">~{targetElo} Elo</span>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 flex flex-col">
          {status === 'setup' && (() => {
            const activePreset =
              BOT_ELO_PRESETS.reduce((best, cur) =>
                Math.abs(cur.elo - targetElo) < Math.abs(best.elo - targetElo) ? cur : best
              );
            const activeTc =
              BOT_TIME_CONTROLS.find((t) => t.id === timeControlId) ?? BOT_TIME_CONTROLS[0]!;
            const timeGroups = [
              { id: 'untimed', label: 'No Clock', icon: Clock, color: 'text-textSecondary' },
              { id: 'bullet', label: 'Bullet', icon: Flame, color: 'text-[#e6912c]' },
              { id: 'blitz', label: 'Blitz', icon: Zap, color: 'text-[#f5c242]' },
              { id: 'rapid', label: 'Rapid', icon: Timer, color: 'text-[#81b64c]' },
            ] as const;
            const categoryControls = BOT_TIME_CONTROLS.filter(
              (t) => t.category === activeTc.category
            );

            return (
              <div className="flex flex-1 flex-col justify-between gap-5">
                <div className="space-y-5">
                  {/* Opponent Identity Banner */}
                  <div className="flex items-center gap-3.5 border-b border-borderSubtle/70 pb-4">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-[#81b64c]/15 text-[#81b64c]">
                      <Bot className="h-6 w-6" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-base font-bold text-white">Stockfish 19</span>
                        <span className="rounded bg-[#302e2b] px-2 py-0.5 font-mono text-xs font-bold text-[#81b64c]">
                          {targetElo}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-textSecondary">
                        {activePreset.label} • {activePreset.description}
                      </p>
                    </div>
                  </div>

                  {nativeAvailable && (
                    <label className="flex items-center justify-between gap-2 text-xs text-textSecondary">
                      Engine
                      <select aria-label="Bot engine" value={backend}
                        onChange={event => setBackend(event.target.value === 'native' ? 'native' : 'wasm')}
                        className="rounded-md bg-[#181715] px-2 py-1.5 text-white">
                        <option value="wasm">WASM Lite</option>
                        <option value="native">Native Stockfish</option>
                      </select>
                    </label>
                  )}

                  {/* Elo Slider + Compact Quick Ticks */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-textSecondary">Approx. Strength</span>
                      <span className="font-mono text-xs text-white">~{targetElo} Elo</span>
                    </div>
                    {(() => {
                      const pct = ((targetElo - 400) / (3200 - 400)) * 100;
                      return (
                        <div className="relative flex h-6 items-center">
                          <div className="h-2 w-full overflow-hidden rounded-full bg-[#181715]">
                            <div
                              className="h-full rounded-full bg-[#81b64c] transition-[width] duration-75"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div
                            className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 rounded-full border-2 border-[#81b64c] bg-white shadow-md transition-[left] duration-75"
                            style={{ left: `${pct}%` }}
                          />
                          <input
                            aria-label="Custom Elo slider"
                            type="range"
                            min={400}
                            max={3200}
                            step={50}
                            value={targetElo}
                            onChange={(e) => setTargetElo(Number(e.target.value))}
                            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                          />
                        </div>
                      );
                    })()}
                    <div className="flex justify-between font-mono text-[10px] text-textSecondary">
                      <span>400</span>
                      <span>1400</span>
                      <span>2400</span>
                      <span>3200</span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5 pt-0.5">
                      {[
                        { label: 'Beginner', elo: 800 },
                        { label: 'Club', elo: 1400 },
                        { label: 'Master', elo: 2400 },
                        { label: 'Max', elo: 3200 },
                      ].map((tier) => (
                        <button
                          key={tier.elo}
                          type="button"
                          onClick={() => setTargetElo(tier.elo)}
                          className={cn(
                            'rounded py-1.5 text-[11px] font-semibold transition-colors',
                            targetElo === tier.elo
                              ? 'bg-[#302e2b] text-white'
                              : 'bg-transparent text-textSecondary hover:bg-[#2a2926] hover:text-white'
                          )}
                        >
                          {tier.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Time Control: Segmented Category + Sub-options */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-textSecondary">Time Control</div>
                    {(() => {
                      const activeGroupIdx = Math.max(
                        0,
                        timeGroups.findIndex((g) => g.id === activeTc.category)
                      );
                      return (
                        <div className="relative grid grid-cols-4 rounded-lg bg-[#181715] p-1">
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute top-1 bottom-1 left-1 rounded-md bg-[#302e2b] shadow-sm transition-transform duration-200 ease-out"
                            style={{
                              width: 'calc((100% - 0.5rem) / 4)',
                              transform: `translateX(${activeGroupIdx * 100}%)`,
                            }}
                          />
                          {timeGroups.map(({ id, label, icon: Icon, color }) => {
                            const selected = activeTc.category === id;
                            return (
                              <button
                                key={id}
                                type="button"
                                onClick={() => {
                                  const first = BOT_TIME_CONTROLS.find((t) => t.category === id);
                                  if (first) setTimeControl(first.id);
                                }}
                                className={cn(
                                  'relative z-10 flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-semibold transition-colors',
                                  selected ? 'text-white' : 'text-textSecondary hover:text-white'
                                )}
                              >
                                <Icon className={cn('h-3.5 w-3.5', selected ? color : 'text-textSecondary')} />
                                <span>{label}</span>
                              </button>
                            );
                          })}
                        </div>
                      );
                    })()}

                    {categoryControls.length > 1 && (() => {
                      const activeSubIdx = Math.max(
                        0,
                        categoryControls.findIndex((tc) => tc.id === timeControlId)
                      );
                      return (
                        <div
                          className="relative grid rounded-lg bg-[#181715] p-1"
                          style={{
                            gridTemplateColumns: `repeat(${categoryControls.length}, minmax(0, 1fr))`,
                          }}
                        >
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute top-1 bottom-1 left-1 rounded-md bg-[#302e2b] ring-1 ring-white/[0.08] shadow-[0_1px_2px_rgba(0,0,0,0.45)] transition-transform duration-200 ease-out"
                            style={{
                              width: `calc((100% - 0.5rem) / ${categoryControls.length})`,
                              transform: `translateX(${activeSubIdx * 100}%)`,
                            }}
                          />
                          {categoryControls.map((tc) => (
                            <button
                              key={tc.id}
                              type="button"
                              onClick={() => setTimeControl(tc.id)}
                              className={cn(
                                'relative z-10 rounded-md py-1.5 font-mono text-xs font-semibold transition-colors',
                                timeControlId === tc.id
                                  ? 'text-white'
                                  : 'text-textSecondary hover:text-white'
                              )}
                            >
                              {tc.label}
                            </button>
                          ))}
                        </div>
                      );
                    })()}
                  </div>

                  {/* Personality & Thinking Speed */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="bot-personality-select"
                        className="block text-xs font-semibold text-textSecondary"
                      >
                        Style
                      </label>
                      <select
                        id="bot-personality-select"
                        value={personality}
                        onChange={(e) => setPersonality(e.target.value as typeof personality)}
                        className="w-full rounded-lg border border-borderSubtle bg-[#181715] px-2.5 py-2 text-xs font-semibold text-white focus:border-[#81b64c] focus:outline-none"
                        title={BOT_PERSONALITIES.find((p) => p.id === personality)?.description}
                      >
                        {BOT_PERSONALITIES.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="bot-speed-select"
                        className="block text-xs font-semibold text-textSecondary"
                      >
                        Thinking Speed
                      </label>
                      <select
                        id="bot-speed-select"
                        value={thinkingSpeed}
                        onChange={(e) => setThinkingSpeed(e.target.value as typeof thinkingSpeed)}
                        className="w-full rounded-lg border border-borderSubtle bg-[#181715] px-2.5 py-2 text-xs font-semibold text-white focus:border-[#81b64c] focus:outline-none"
                        title={BOT_THINKING_SPEEDS.find((s) => s.id === thinkingSpeed)?.description}
                      >
                        {BOT_THINKING_SPEEDS.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Side Selector: Clean Segmented Pill */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-textSecondary">I Play As</div>
                    {(() => {
                      const sideOptions = [
                        { id: 'w', label: 'White', swatch: 'bg-[#f4f3ef]' },
                        { id: 'random', label: 'Random', swatch: null },
                        { id: 'b', label: 'Black', swatch: 'bg-[#403d39] border border-[#57544f]' },
                      ] as const;
                      const activeSideIdx = Math.max(
                        0,
                        sideOptions.findIndex((o) => o.id === sideChoice)
                      );
                      return (
                        <div className="relative grid grid-cols-3 rounded-lg bg-[#181715] p-1">
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute top-1 bottom-1 left-1 rounded-md bg-[#302e2b] shadow-sm transition-transform duration-200 ease-out"
                            style={{
                              width: 'calc((100% - 0.5rem) / 3)',
                              transform: `translateX(${activeSideIdx * 100}%)`,
                            }}
                          />
                          {sideOptions.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setSideChoice(opt.id)}
                              className={cn(
                                'relative z-10 flex items-center justify-center gap-2 rounded-md py-2 text-xs font-semibold transition-colors',
                                sideChoice === opt.id
                                  ? 'text-white'
                                  : 'text-textSecondary hover:text-white'
                              )}
                            >
                              {opt.swatch ? (
                                <span className={cn('h-3.5 w-3.5 rounded-[3px]', opt.swatch)} />
                              ) : (
                                <Shuffle className="h-3.5 w-3.5" />
                              )}
                              <span>{opt.label}</span>
                            </button>
                          ))}
                        </div>
                      );
                    })()}
                  </div>
                </div>

                {/* Primary Play CTA */}
                <button
                  type="button"
                  onClick={() => startMatch(sideChoice, targetElo)}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#81b64c] py-3.5 text-base font-bold text-white shadow-[0_4px_0_0_#5d8734] transition-all hover:bg-[#95c95e] active:translate-y-0.5"
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span>Play</span>
                </button>
              </div>
            );
          })()}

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

              {fallbackReason && <p role="status" className="text-xs text-textSecondary">
                Native Stockfish unavailable. Playing with WASM Lite.
              </p>}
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
              <Button
                size="sm"
                variant="ghost"
                onClick={resetToSetup}
                title="Quit match and return to setup"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Quit</span>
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
