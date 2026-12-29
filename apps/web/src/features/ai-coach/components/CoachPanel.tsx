import { useEffect, useState } from 'react';
import { Bot, Send, Sparkles, Square as StopIcon } from 'lucide-react';
import { Chess } from 'chess.js';
import type { AnalyzedPly, PrincipalVariation, SkillLevel } from '@chesslens/shared-types';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { useBoardStore } from '@/features/chessboard';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { parseAndValidateCoachMoves } from '../services/moveValidator';
import { useCoachStore } from '../store/useCoachStore';

interface CoachPanelProps {
  gameId?: number;
  activePly?: AnalyzedPly;
  recentHistorySan?: string[];
  principalVariations?: PrincipalVariation[];
  opening?: { eco: string; name: string } | null;
}

const SKILL_LEVELS: SkillLevel[] = ['beginner', 'intermediate', 'advanced', 'master'];

export function CoachPanel({
  gameId,
  activePly,
  recentHistorySan = [],
  principalVariations = [],
  opening = null,
}: CoachPanelProps) {
  const [input, setInput] = useState('');
  const { skillLevel, setSkillLevel } = useSettingsStore();
  const {
    messages,
    isStreaming,
    isThinking,
    healthStatus,
    activeStreamText,
    checkHealth,
    explainAnalyzedMove,
    sendChat,
    stopStreaming,
  } = useCoachStore();
  const playUserMove = useBoardStore((s) => s.playUserMove);

  useEffect(() => {
    void checkHealth();
  }, [checkHealth]);

  const handleMovePillClick = (san: string, fen: string) => {
    try {
      const chess = new Chess(fen);
      const move = chess.move(san);
      if (move) {
        playUserMove(move.from, move.to, move.promotion as 'q' | 'r' | 'b' | 'n' | undefined);
      }
    } catch {
      // Ignore invalid move preview
    }
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isStreaming) return;
    const text = input;
    setInput('');
    void sendChat(text);
  };

  const isOnline = Boolean(healthStatus?.reachable && healthStatus?.modelAvailable);

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-accentSecondary" />
          <h2 className="text-sm font-semibold">AI Coach</h2>
          <Badge className="text-[10px]">
            {isOnline ? 'Qwen3 8B Online' : 'Offline Engine Fallback'}
          </Badge>
        </div>

        <select
          aria-label="Coaching skill level"
          value={skillLevel}
          onChange={(e) => setSkillLevel(e.target.value as SkillLevel)}
          className="rounded-control border border-borderSubtle bg-canvas px-2 py-1 text-xs text-textPrimary focus:border-accentPrimary focus:outline-none"
        >
          {SKILL_LEVELS.map((lvl) => (
            <option key={lvl} value={lvl}>
              {lvl.charAt(0).toUpperCase() + lvl.slice(1)}
            </option>
          ))}
        </select>
      </div>

      {activePly && gameId !== undefined && (
        <Button
          size="sm"
          variant="secondary"
          disabled={isStreaming}
          onClick={() =>
            void explainAnalyzedMove({
              gameId,
              ply: activePly,
              recentHistorySan,
              principalVariations,
              opening,
            })
          }
        >
          <Sparkles className="h-3.5 w-3.5 text-accentSecondary" />
          <span>
            Explain {activePly.moveNumber}
            {activePly.side === 'w' ? '.' : '...'} {activePly.san}
          </span>
        </Button>
      )}

      <div className="max-h-64 space-y-2 overflow-y-auto rounded-control border border-borderSubtle bg-canvas/70 p-2.5 text-xs">
        {messages.length === 0 && !isStreaming ? (
          <p className="text-textSecondary">
            Select an analyzed move and click <strong>Explain</strong>, or ask a chess question below.
          </p>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={
                msg.role === 'user'
                  ? 'ml-6 rounded-control bg-accentPrimary/15 px-2.5 py-1.5 text-textPrimary'
                  : 'mr-4 rounded-control bg-elevated px-2.5 py-2 text-textPrimary leading-relaxed'
              }
            >
              {msg.role === 'assistant' ? (
                <div className="space-y-1">
                  <div>
                    {parseAndValidateCoachMoves(msg.content, msg.validationFen ?? null).map(
                      (seg, i) =>
                        seg.type === 'move' && (seg.fen ?? msg.validationFen) ? (
                          <button
                            key={i}
                            type="button"
                            onClick={() =>
                              handleMovePillClick(seg.content, seg.fen ?? msg.validationFen!)
                            }
                            className="mx-0.5 inline-block rounded bg-accentPrimary/20 px-1 py-0.5 font-mono text-[11px] font-semibold text-accentPrimary hover:bg-accentPrimary/30"
                          >
                            {seg.content}
                          </button>
                        ) : (
                          <span key={i}>{seg.content}</span>
                        )
                    )}
                  </div>
                  {msg.isFallback && (
                    <div className="text-[10px] text-textSecondary">
                      Deterministic Stockfish summary (Ollama offline)
                    </div>
                  )}
                </div>
              ) : (
                msg.content
              )}
            </div>
          ))
        )}

        {isStreaming && (
          <div className="mr-4 rounded-control bg-elevated px-2.5 py-2 text-textPrimary">
            {isThinking ? (
              <span className="italic text-textSecondary">Coach is thinking...</span>
            ) : (
              <span>{activeStreamText || '...'}</span>
            )}
          </div>
        )}
      </div>

      <form onSubmit={handleSend} className="flex items-center gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about this position or plan..."
          className="flex-1 rounded-control border border-borderSubtle bg-canvas px-3 py-1.5 text-xs text-textPrimary placeholder:text-textSecondary focus:border-accentPrimary focus:outline-none"
        />
        {isStreaming ? (
          <Button type="button" size="sm" variant="secondary" onClick={stopStreaming}>
            <StopIcon className="h-3.5 w-3.5" />
          </Button>
        ) : (
          <Button type="submit" size="sm" disabled={!input.trim()}>
            <Send className="h-3.5 w-3.5" />
          </Button>
        )}
      </form>
    </Card>
  );
}
