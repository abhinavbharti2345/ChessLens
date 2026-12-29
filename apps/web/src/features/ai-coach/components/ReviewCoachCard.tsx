import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Bot,
  Eye,
  FileText,
  GitBranch,
  Lightbulb,
  Play,
  RotateCcw,
  Send,
  Sparkles,
  Square as StopIcon,
} from 'lucide-react';
import { Chess, type Square } from 'chess.js';
import { generateDeterministicHint } from '@chesslens/analysis-core';
import type { ParsedMove } from '@chesslens/chess-core';
import { formatEngineScore } from '@chesslens/engine-core';
import type { AnalyzedPly, EvalResult, PrincipalVariation, SkillLevel } from '@chesslens/shared-types';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { getCachedPositionEval } from '@/database/positionCacheRepository';
import { useBoardStore } from '@/features/chessboard';
import { ClassificationBadge } from '@/features/game-review';
import { useOllamaStatusStore } from '@/stores/useOllamaStatusStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { CoachMarkdown } from './CoachMarkdown';
import {
  buildCoachMoveContext,
  isKeyMomentClassification,
  useCoachStore,
} from '../store/useCoachStore';

interface ReviewCoachCardProps {
  gameId: number;
  whiteName: string;
  blackName: string;
  userSide?: 'w' | 'b' | null;
  result: string;
  whiteAccuracy: number | null;
  blackAccuracy: number | null;
  analyzedPlies: AnalyzedPly[];
  activePly?: AnalyzedPly;
  currentFen?: string;
  variationMove?: ParsedMove | null;
  variationAnchorPly?: AnalyzedPly | null;
  currentEval?: EvalResult | null;
  isEngineAnalyzing?: boolean;
  isGameAnalyzing: boolean;
  principalVariations: PrincipalVariation[];
  opening: { eco: string; name: string } | null;
  onJumpToPly: (ply: number) => void;
  onExitVariation?: () => void;
}

const SKILL_LEVELS: SkillLevel[] = ['beginner', 'intermediate', 'advanced', 'master'];

export function ReviewCoachCard({
  gameId,
  whiteName,
  blackName,
  userSide,
  result,
  whiteAccuracy,
  blackAccuracy,
  analyzedPlies,
  activePly,
  currentFen,
  variationMove,
  variationAnchorPly,
  currentEval,
  isEngineAnalyzing = false,
  isGameAnalyzing,
  principalVariations,
  opening,
  onJumpToPly,
  onExitVariation,
}: ReviewCoachCardProps) {
  const [input, setInput] = useState('');
  const { skillLevel, setSkillLevel, depth, multipv, engineVariant } = useSettingsStore();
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
    activeWhatIfExplanation,
    activeHintExplanation,
    hintLevel,
    hintFen,
    gameSummaryText,
    autoExplainKeyMoments,
    isStreaming,
    isThinking,
    healthStatus,
    activeStreamText,
    setAutoExplainKeyMoments,
    checkHealth,
    explainAnalyzedMove,
    explainWhatIfMove,
    clearWhatIfExplanation,
    setHintLevel,
    resetHint,
    explainHintMove,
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
    if (variationMove) return;
    if (!activePly || !autoExplainKeyMoments || isGameAnalyzing) return;
    if (!isKeyMomentClassification(activePly.classification)) return;
    if (activeMoveExplanation?.ply === activePly.ply) return;

    const matchingPvs =
      !isEngineAnalyzing && currentEval?.fen === activePly.fenAfter ? principalVariations : [];

    void explainAnalyzedMove({
      gameId,
      ply: activePly,
      recentHistorySan,
      principalVariations: matchingPvs,
      opening,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePly?.ply, autoExplainKeyMoments, isGameAnalyzing, variationMove?.fenAfter]);

  // What-If mode: when user plays an alternative move, wait for Stockfish on fenAfter, then explain
  useEffect(() => {
    if (!variationMove) {
      clearWhatIfExplanation();
      return;
    }
    if (isGameAnalyzing || isEngineAnalyzing) return;
    if (!currentEval || currentEval.fen !== variationMove.fenAfter) return;
    if (activeWhatIfExplanation?.fenAfter === variationMove.fenAfter) return;

    let cancelled = false;
    const runWhatIf = async () => {
      const cachedBefore = await getCachedPositionEval(
        variationMove.fenBefore,
        depth,
        multipv,
        engineVariant
      );
      if (cancelled) return;

      const evalBefore: EvalResult =
        cachedBefore ??
        (variationAnchorPly && variationAnchorPly.fenAfter === variationMove.fenBefore
          ? {
              fen: variationMove.fenBefore,
              normalizedFen: variationMove.fenBefore,
              depth,
              lines: [
                {
                  multipv: 1,
                  depth,
                  nodes: 0,
                  nps: 0,
                  score: variationAnchorPly.evalAfter,
                  pvUci: [],
                  pvSan: [],
                },
              ],
              bestMoveUci: '',
              bestMoveSan: '',
              timestamp: Date.now(),
              source: 'wasm-mt',
            }
          : {
              fen: variationMove.fenBefore,
              normalizedFen: variationMove.fenBefore,
              depth,
              lines: [
                {
                  multipv: 1,
                  depth,
                  nodes: 0,
                  nps: 0,
                  score: { type: 'cp', value: 20 },
                  pvUci: [],
                  pvSan: [],
                },
              ],
              bestMoveUci: '',
              bestMoveSan: '',
              timestamp: Date.now(),
              source: 'wasm-mt',
            });

      void explainWhatIfMove({
        move: variationMove,
        evalBefore,
        evalAfter: currentEval,
        recentHistorySan,
        opening,
      });
    };

    void runWhatIf();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    variationMove?.fenAfter,
    currentEval?.fen,
    isEngineAnalyzing,
    isGameAnalyzing,
    depth,
    multipv,
    engineVariant,
  ]);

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
    const matchingPvs =
      activePly && !isEngineAnalyzing && currentEval?.fen === activePly.fenAfter
        ? principalVariations
        : [];
    const moveCtx = activePly
      ? buildCoachMoveContext({
          ply: activePly,
          recentHistorySan,
          principalVariations: matchingPvs,
          opening,
        })
      : undefined;
    void sendChat(text, moveCtx);
  };

  const isOnline = Boolean(healthStatus?.reachable && healthStatus?.modelAvailable);
  const currentExplanation =
    activePly && activeMoveExplanation?.ply === activePly.ply ? activeMoveExplanation : null;
  const currentWhatIf =
    variationMove && activeWhatIfExplanation?.fenAfter === variationMove.fenAfter
      ? activeWhatIfExplanation
      : null;
  const whatIfPvSan =
    currentWhatIf?.refutationPvSan ??
    (currentEval && variationMove && currentEval.fen === variationMove.fenAfter
      ? currentEval.lines[0]?.pvSan.slice(0, 6) ?? []
      : []);

  const activeHint =
    currentFen && hintLevel > 0 && hintFen === currentFen
      ? generateDeterministicHint({
          fen: currentFen,
          evalResult: currentEval?.fen === currentFen ? currentEval : null,
        })
      : null;
  const isHintHidingAnswers = Boolean(activeHint && hintLevel < 4);
  const currentHintExplanation =
    currentFen && activeHintExplanation?.fen === currentFen ? activeHintExplanation : null;

  const handleStartOrAdvanceHint = () => {
    if (!currentFen) return;
    const nextLevel = hintFen !== currentFen || hintLevel === 0 ? 1 : Math.min(4, hintLevel + 1);
    setHintLevel(nextLevel as 1 | 2 | 3 | 4, currentFen);
    if (nextLevel === 4 && currentEval && currentEval.fen === currentFen) {
      void explainHintMove({ fen: currentFen, evalResult: currentEval, opening });
    }
  };

  useEffect(() => {
    if (
      currentFen &&
      hintLevel === 4 &&
      hintFen === currentFen &&
      currentEval?.fen === currentFen &&
      !currentHintExplanation &&
      !isStreaming &&
      !activeHint?.isTerminal
    ) {
      void explainHintMove({ fen: currentFen, evalResult: currentEval, opening });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hintLevel, hintFen, currentFen, currentEval?.fen]);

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

      {/* Progressive Hint Slot */}
      {activeHint ? (
        <div className="space-y-2.5 rounded-control border border-amber-400/40 bg-amber-400/10 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Lightbulb className="h-3.5 w-3.5 text-amber-400" />
              <span className="text-xs font-semibold text-white">
                Hint (
                {hintLevel === 1
                  ? '1/4 Direction'
                  : hintLevel === 2
                    ? '2/4 Piece'
                    : hintLevel === 3
                      ? '3/4 Tactical Idea'
                      : '4/4 Reveal'}
                )
              </span>
            </div>
            <Button size="sm" variant="ghost" onClick={resetHint}>
              <span>Exit Hint</span>
            </Button>
          </div>

          {activeHint.isTerminal ? (
            <p className="text-[13px] text-textPrimary">{activeHint.themeHint}</p>
          ) : activeHint.unavailableReason === 'unavailable' ? (
            <p className="text-[13px] italic text-textSecondary">
              {isEngineAnalyzing ? 'Stockfish is evaluating this position...' : activeHint.themeHint}
            </p>
          ) : (
            <div className="space-y-2">
              <div className="rounded-control border border-borderSubtle bg-canvas/70 px-2.5 py-2 text-[13px] text-textPrimary">
                <span className="font-semibold text-amber-300">Direction: </span>
                {activeHint.themeHint}
              </div>

              {hintLevel >= 2 && activeHint.pieceHint && (
                <div className="rounded-control border border-amber-400/30 bg-canvas/70 px-2.5 py-2 text-[13px] text-textPrimary">
                  <span className="font-semibold text-amber-300">Piece: </span>
                  {activeHint.pieceHint.message}
                </div>
              )}

              {hintLevel >= 3 && (
                <div className="rounded-control border border-amber-400/30 bg-canvas/70 px-2.5 py-2 text-[13px] text-textPrimary">
                  <span className="font-semibold text-amber-300">Idea: </span>
                  {activeHint.tacticalIdeaHint}
                </div>
              )}

              {hintLevel >= 4 && activeHint.reveal && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-classification-best/40 bg-classification-best/10 px-2.5 py-2 text-xs">
                    <span className="font-mono font-bold text-classification-best">
                      Best: {activeHint.reveal.bestMoveSan} ({activeHint.reveal.from} →{' '}
                      {activeHint.reveal.to})
                    </span>
                    <span className="font-mono text-[11px] text-textSecondary">
                      {formatEngineScore(activeHint.reveal.score)}
                    </span>
                  </div>

                  {activeHint.reveal.pvSan.length > 0 && currentFen && (() => {
                    const pvSteps: Array<{ san: string; fen: string }> = [];
                    try {
                      const b = new Chess(currentFen);
                      for (const san of activeHint.reveal.pvSan.slice(0, 6)) {
                        const stepFen = b.fen();
                        b.move(san);
                        pvSteps.push({ san, fen: stepFen });
                      }
                    } catch {
                      // Ignore malformed PV
                    }
                    return pvSteps.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1.5 rounded-control border border-borderSubtle bg-canvas/70 px-2.5 py-1.5">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-textSecondary">
                          Line:
                        </span>
                        {pvSteps.map((step, idx) => (
                          <button
                            key={`${step.san}-${idx}`}
                            type="button"
                            onClick={() => handleMovePillClick(step.san, step.fen)}
                            className="rounded bg-elevated px-1.5 py-0.5 font-mono text-[11px] text-textPrimary hover:bg-accentPrimary/20 hover:text-white transition-colors"
                          >
                            {step.san}
                          </button>
                        ))}
                      </div>
                    ) : null;
                  })()}

                  {isStreaming && !currentHintExplanation ? (
                    <div className="text-[13.5px] text-textPrimary leading-relaxed">
                      {isThinking ? (
                        <span className="italic text-textSecondary">Coach is thinking...</span>
                      ) : (
                        <CoachMarkdown
                          text={activeStreamText || 'Explaining best move...'}
                          validationFen={currentFen}
                        />
                      )}
                    </div>
                  ) : currentHintExplanation ? (
                    <CoachMarkdown
                      text={currentHintExplanation.text}
                      validationFen={currentHintExplanation.fen}
                      onMoveClick={handleMovePillClick}
                    />
                  ) : null}
                </div>
              )}

              {hintLevel < 4 && (
                <Button size="sm" onClick={handleStartOrAdvanceHint}>
                  <Lightbulb className="h-3.5 w-3.5" />
                  <span>
                    {hintLevel === 1
                      ? 'Next: Piece Hint'
                      : hintLevel === 2
                        ? 'Next: Tactical Idea'
                        : 'Reveal Best Move'}
                  </span>
                </Button>
              )}
            </div>
          )}
        </div>
      ) : null}

      {/* Active Move Coaching Slot (What-If or Mainline) */}
      {isHintHidingAnswers ? null : variationMove ? (
        <div className="space-y-2.5 rounded-control border border-accentSecondary/40 bg-accentSecondary/10 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <GitBranch className="h-3.5 w-3.5 text-accentSecondary" />
              <span className="font-mono text-xs font-semibold text-white">
                What If: {variationMove.moveNumber}
                {variationMove.side === 'w' ? '.' : '...'} {variationMove.san}
              </span>
              {currentWhatIf && (
                <ClassificationBadge classification={currentWhatIf.classification} showLabel />
              )}
            </div>
            <div className="flex items-center gap-2">
              {currentWhatIf && (
                <span className="font-mono text-[11px] text-textSecondary tabular-nums">
                  {formatEngineScore(currentWhatIf.evalBefore)} →{' '}
                  {formatEngineScore(currentWhatIf.evalAfter)}
                </span>
              )}
              {onExitVariation && (
                <Button size="sm" variant="secondary" onClick={onExitVariation}>
                  <RotateCcw className="h-3 w-3" />
                  <span>Back</span>
                </Button>
              )}
            </div>
          </div>

          {whatIfPvSan.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-control border border-borderSubtle bg-canvas/70 px-2.5 py-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-textSecondary">
                Line:
              </span>
              {whatIfPvSan.map((san, idx) => (
                <button
                  key={`${san}-${idx}`}
                  type="button"
                  onClick={() => handleMovePillClick(san, variationMove.fenAfter)}
                  className="rounded bg-elevated px-1.5 py-0.5 font-mono text-[11px] text-textPrimary hover:bg-accentPrimary/20 hover:text-white transition-colors"
                >
                  {san}
                </button>
              ))}
            </div>
          )}

          {isEngineAnalyzing || currentEval?.fen !== variationMove.fenAfter ? (
            <p className="text-[13px] italic text-textSecondary">
              Stockfish evaluating What-If move...
            </p>
          ) : isStreaming && !currentWhatIf ? (
            <div className="text-[13.5px] text-textPrimary leading-relaxed">
              {isThinking ? (
                <span className="italic text-textSecondary">Coach is thinking...</span>
              ) : (
                <CoachMarkdown
                  text={activeStreamText || 'Analyzing What-If line...'}
                  validationFen={variationMove.fenAfter}
                />
              )}
            </div>
          ) : currentWhatIf ? (
            <CoachMarkdown
              text={currentWhatIf.text}
              validationFen={currentWhatIf.fenAfter}
              onMoveClick={handleMovePillClick}
            />
          ) : (
            <p className="text-[13px] text-textSecondary">
              Preparing What-If commentary...
            </p>
          )}
        </div>
      ) : activePly ? (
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
            <div className="text-[13.5px] text-textPrimary leading-relaxed">
              {isThinking ? (
                <span className="italic text-textSecondary">Coach is thinking...</span>
              ) : (
                <CoachMarkdown text={activeStreamText || 'Analyzing move...'} />
              )}
            </div>
          ) : currentExplanation ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-1.5 rounded-control border border-borderSubtle bg-canvas/70 px-2.5 py-1.5 text-[11px]">
                <span className="font-semibold uppercase tracking-wide text-textSecondary">
                  Best:
                </span>
                <span className="font-mono font-semibold text-classification-best">
                  {activePly.bestMoveSan}
                </span>
                {(() => {
                  const stepped: Array<{ san: string; fen: string }> = [];
                  try {
                    const b = new Chess(activePly.fenBefore);
                    const line = activePly.bestLineSan ?? [];
                    if (line[0]) b.move(line[0]);
                    for (const san of line.slice(1, 5)) {
                      const f = b.fen();
                      b.move(san);
                      stepped.push({ san, fen: f });
                    }
                  } catch {
                    // Fallback gracefully on malformed bestLineSan
                  }
                  return stepped.map((step, idx) => (
                    <button
                      key={`${step.san}-${idx}`}
                      type="button"
                      onClick={() => handleMovePillClick(step.san, step.fen)}
                      className="rounded bg-elevated px-1.5 py-0.5 font-mono text-textPrimary hover:bg-accentPrimary/20 hover:text-white transition-colors"
                    >
                      {step.san}
                    </button>
                  ));
                })()}
              </div>
              <CoachMarkdown
                text={currentExplanation.text}
                validationFen={currentExplanation.validationFen}
                alternateFen={activePly.fenBefore}
                onMoveClick={handleMovePillClick}
              />
            </div>
          ) : (
            <p className="text-[13px] text-textSecondary">
              {isHintHidingAnswers ? (
                'Best move hidden during Hint Mode.'
              ) : (
                <>
                  Stockfish best move:{' '}
                  <strong className="font-mono text-textPrimary">{activePly.bestMoveSan}</strong>.
                  Click <strong>Explain</strong> for Qwen3 commentary.
                </>
              )}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {currentFen && (
              <Button size="sm" variant="secondary" onClick={handleStartOrAdvanceHint}>
                <Lightbulb className="h-3.5 w-3.5 text-amber-400" />
                <span>Hint</span>
              </Button>
            )}

            {activePly.uci !== activePly.bestMoveUci && !isHintHidingAnswers && (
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
                onClick={() => {
                  const matchingPvs =
                    !isEngineAnalyzing && currentEval?.fen === activePly.fenAfter
                      ? principalVariations
                      : [];
                  void explainAnalyzedMove({
                    gameId,
                    ply: activePly,
                    recentHistorySan,
                    principalVariations: matchingPvs,
                    opening,
                  });
                }}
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
          <div className="flex items-center gap-2">
            {currentFen && (
              <Button size="sm" variant="secondary" onClick={handleStartOrAdvanceHint}>
                <Lightbulb className="h-3.5 w-3.5 text-amber-400" />
                <span>Hint</span>
              </Button>
            )}
            {nextKeyPly && (
              <Button size="sm" onClick={() => onJumpToPly(nextKeyPly.ply)}>
                <span>First Key Moment</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Summarize Game */}
      {!isHintHidingAnswers && analyzedPlies.length > 0 && !isGameAnalyzing && (
        <div className="space-y-2">
          {gameSummaryText ? (
            <div className="rounded-control border border-accentPrimary/30 bg-accentPrimary/10 p-3">
              <div className="mb-1.5 text-xs font-bold uppercase tracking-wide text-accentPrimary">
                Game Summary
              </div>
              <CoachMarkdown text={gameSummaryText} />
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
                  userSide,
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
      {!isHintHidingAnswers && messages.length > 0 && (
        <div className="max-h-48 space-y-2 overflow-y-auto rounded-control border border-borderSubtle bg-canvas/60 p-2.5">
          {messages.slice(-4).map((m) => (
            <div
              key={m.id}
              className={
                m.role === 'user'
                  ? 'ml-4 rounded bg-accentPrimary/15 px-2.5 py-1.5 text-[13px] text-textPrimary'
                  : 'mr-2 rounded bg-elevated px-2.5 py-2 text-textPrimary'
              }
            >
              {m.role === 'user' ? m.content : <CoachMarkdown text={m.content} />}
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
