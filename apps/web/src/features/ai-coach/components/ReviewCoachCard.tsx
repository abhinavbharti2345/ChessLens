import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Bot,
  Eye,
  FileText,
  Play,
  Send,
  Sparkles,
  Square as StopIcon,
} from 'lucide-react';
import { Chess, type Square } from 'chess.js';
import { formatEngineScore } from '@chesslens/engine-core';
import type { AnalyzedPly, PrincipalVariation, SkillLevel } from '@chesslens/shared-types';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { useBoardStore } from '@/features/chessboard';
import { ClassificationBadge } from '@/features/game-review';
import { useOllamaStatusStore } from '@/stores/useOllamaStatusStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { parseAndValidateCoachMoves } from '../services/moveValidator';
import {
  buildCoachMoveContext,
  isKeyMomentClassification,
  useCoachStore,
} from '../store/useCoachStore';

interface ReviewCoachCardProps {
  gameId: number;
  whiteName: string;
  blackName: string;
  result: string;
  whiteAccuracy: number | null;
  blackAccuracy: number | null;
  analyzedPlies: AnalyzedPly[];
  activePly?: AnalyzedPly;
  isGameAnalyzing: boolean;
  principalVariations: PrincipalVariation[];
  opening: { eco: string; name: string } | null;
  onJumpToPly: (ply: number) => void;
}

const SKILL_LEVELS: SkillLevel[] = ['beginner', 'intermediate', 'advanced', 'master'];

export function ReviewCoachCard({
  gameId,
  whiteName,
  blackName,
  result,
  whiteAccuracy,
  blackAccuracy,
  analyzedPlies,
  activePly,
  isGameAnalyzing,
  principalVariations,
  opening,
  onJumpToPly,
}: ReviewCoachCardProps) {
  const [input, setInput] = useState('');
  const { skillLevel, setSkillLevel } = useSettingsStore();
  const {
    status: ollamaStatus,
    error: ollamaError,
    checkStatus,
    startOllama,
  } = useOllamaStatusStore();

  useEffect(() => {
    void checkStatus();
  }, [checkStatus]);
  const { playUserMove, setArrows } = useBoardStore();
  const {
    messages,
    activeMoveExplanation,
    gameSummaryText,
    autoExplainKeyMoments,
    isStreaming,
    isThinking,
    healthStatus,
    activeStreamText,
    setAutoExplainKeyMoments,
    checkHealth,
    explainAnalyzedMove,
    summarizeGame,
    sendChat,
    stopStreaming,
  } = useCoachStore();

  useEffect(() => {
    void checkHealth();
  }, [checkHealth]);

  const recentHistorySan = activePly
    ? analyzedPlies.slice(Math.max(0, activePly.ply - 10), activePly.ply).map((p) => p.san)
    : [];

  // Auto-explain Key Moments when stepping onto a turning point
  useEffect(() => {
    if (!activePly || !autoExplainKeyMoments || isGameAnalyzing) return;
    if (!isKeyMomentClassification(activePly.classification)) return;
    if (activeMoveExplanation?.ply === activePly.ply) return;

    void explainAnalyzedMove({
      gameId,
      ply: activePly,
      recentHistorySan,
      principalVariations,
      opening,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePly?.ply, autoExplainKeyMoments, isGameAnalyzing]);

  const nextKeyPly = activePly
    ? analyzedPlies.find(
        (p) => p.ply > activePly.ply && isKeyMomentClassification(p.classification)
      )
    : analyzedPlies.find((p) => isKeyMomentClassification(p.classification));

  const handleShowBestMove = () => {
    if (!activePly || activePly.bestMoveUci.length < 4) return;
    const from = activePly.bestMoveUci.slice(0, 2) as Square;
    const to = activePly.bestMoveUci.slice(2, 4) as Square;
    setArrows([{ from, to, color: 'rgba(52, 211, 153, 0.9)' }]);
  };

  const handleMovePillClick = (san: string, fen: string) => {
    try {
      const chess = new Chess(fen);
      const move = chess.move(san);
      if (move) {
        playUserMove(move.from, move.to, move.promotion as 'q' | 'r' | 'b' | 'n' | undefined);
      }
    } catch {
      // Ignore invalid preview
    }
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isStreaming) return;
    const text = input;
    setInput('');
    const moveCtx = activePly
      ? buildCoachMoveContext({
          ply: activePly,
          recentHistorySan,
          principalVariations,
          opening,
        })
      : undefined;
    void sendChat(text, moveCtx);
  };

  const isOnline = Boolean(healthStatus?.reachable && healthStatus?.modelAvailable);
  const currentExplanation =
    activePly && activeMoveExplanation?.ply === activePly.ply ? activeMoveExplanation : null;

  return (
    <Card className="space-y-3 border-accentSecondary/30">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-accentSecondary" />
          <h2 className="text-sm font-semibold">AI Coach</h2>
          <Badge className="text-[10px]">
            {isOnline ? 'Qwen3 8B Online' : 'Offline Fallback'}
          </Badge>
        </div>

        <div className="flex items-center gap-2">
          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-textSecondary">
            <input
              type="checkbox"
              checked={autoExplainKeyMoments}
              onChange={(e) => setAutoExplainKeyMoments(e.target.checked)}
              className="accent-accentPrimary"
            />
            <span>Auto-explain key moves</span>
          </label>

          <select
            aria-label="Coaching skill level"
            value={skillLevel}
            onChange={(e) => setSkillLevel(e.target.value as SkillLevel)}
            className="rounded-control border border-borderSubtle bg-canvas px-2 py-1 text-xs text-textPrimary"
          >
            {SKILL_LEVELS.map((lvl) => (
              <option key={lvl} value={lvl}>
                {lvl.charAt(0).toUpperCase() + lvl.slice(1)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {(ollamaStatus === 'offline' || ollamaStatus === 'starting') && (
        <div className="space-y-1.5 rounded-control border border-accentPrimary/30 bg-accentPrimary/10 px-3 py-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-textSecondary">
              {ollamaStatus === 'starting'
                ? 'Starting Ollama for Qwen3 8B...'
                : 'Ollama is offline. Start it for AI coaching.'}
            </span>
            <Button
              size="sm"
              disabled={ollamaStatus === 'starting'}
              onClick={() => void startOllama()}
            >
              <Play className="h-3.5 w-3.5" />
              <span>{ollamaStatus === 'starting' ? 'Starting...' : 'Start Ollama'}</span>
            </Button>
          </div>
          {ollamaError && <p className="text-[11px] text-[#e04f4c]">{ollamaError}</p>}
        </div>
      )}

      {/* Active Move Coaching Slot */}
      {activePly ? (
        <div className="space-y-2.5 rounded-control border border-borderSubtle bg-elevated/50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-semibold">
                {activePly.moveNumber}
                {activePly.side === 'w' ? '.' : '...'} {activePly.san}
              </span>
              <ClassificationBadge classification={activePly.classification} showLabel />
            </div>
            <span className="font-mono text-[11px] text-textSecondary tabular-nums">
              {formatEngineScore(activePly.evalBefore)} → {formatEngineScore(activePly.evalAfter)}
            </span>
          </div>

          {isStreaming && !currentExplanation ? (
            <p className="text-xs text-textPrimary leading-relaxed">
              {isThinking ? (
                <span className="italic text-textSecondary">Coach is thinking...</span>
              ) : (
                <span>{activeStreamText || 'Analyzing move...'}</span>
              )}
            </p>
          ) : currentExplanation ? (
            <div className="text-xs text-textPrimary leading-relaxed">
              {parseAndValidateCoachMoves(
                currentExplanation.text,
                currentExplanation.validationFen
              ).map((seg, i) =>
                seg.type === 'move' ? (
                  <button
                    key={i}
                    type="button"
                    onClick={() =>
                      handleMovePillClick(seg.content, currentExplanation.validationFen)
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
          ) : (
            <p className="text-xs text-textSecondary">
              Stockfish best move:{' '}
              <strong className="font-mono text-textPrimary">{activePly.bestMoveSan}</strong>. Click{' '}
              <strong>Explain</strong> for Qwen3 commentary.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {activePly.uci !== activePly.bestMoveUci && (
              <Button size="sm" variant="secondary" onClick={handleShowBestMove}>
                <Eye className="h-3.5 w-3.5 text-classification-best" />
                <span>Show Best ({activePly.bestMoveSan})</span>
              </Button>
            )}

            {!currentExplanation && (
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
                <span>Explain Move</span>
              </Button>
            )}

            {nextKeyPly && (
              <Button size="sm" onClick={() => onJumpToPly(nextKeyPly.ply)}>
                <span>Next Key Moment</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-borderSubtle bg-elevated/40 p-3 text-xs text-textSecondary">
          <span>
            {analyzedPlies.length > 0
              ? 'Step to any move or jump to the first key moment.'
              : 'Click Analyze Game above to unlock Stockfish + AI coaching.'}
          </span>
          {nextKeyPly && (
            <Button size="sm" onClick={() => onJumpToPly(nextKeyPly.ply)}>
              <span>First Key Moment</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      )}

      {/* Summarize Game */}
      {analyzedPlies.length > 0 && !isGameAnalyzing && (
        <div className="space-y-2">
          {gameSummaryText ? (
            <div className="rounded-control border border-accentPrimary/30 bg-accentPrimary/10 p-2.5 text-xs text-textPrimary leading-relaxed">
              <div className="mb-1 font-semibold text-accentPrimary">Game Summary</div>
              {gameSummaryText}
            </div>
          ) : (
            <Button
              size="sm"
              variant="secondary"
              disabled={isStreaming}
              onClick={() =>
                void summarizeGame({
                  gameId,
                  whiteName,
                  blackName,
                  result,
                  whiteAccuracy,
                  blackAccuracy,
                  opening,
                  plies: analyzedPlies,
                })
              }
            >
              <FileText className="h-3.5 w-3.5 text-accentPrimary" />
              <span>Summarize Game</span>
            </Button>
          )}
        </div>
      )}

      {/* Recent Follow-up Q&A */}
      {messages.length > 0 && (
        <div className="max-h-36 space-y-1.5 overflow-y-auto rounded-control border border-borderSubtle bg-canvas/60 p-2 text-xs">
          {messages.slice(-4).map((m) => (
            <div
              key={m.id}
              className={
                m.role === 'user'
                  ? 'ml-4 rounded bg-accentPrimary/15 px-2 py-1 text-textPrimary'
                  : 'mr-2 rounded bg-elevated px-2 py-1 text-textPrimary'
              }
            >
              {m.content}
            </div>
          ))}
        </div>
      )}

      <form onSubmit={handleSend} className="flex items-center gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask Coach about this position..."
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
