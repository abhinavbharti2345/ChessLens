import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Bot, ChevronRight, Cpu, Play, SearchCode, Sparkles, Square as StopIcon, Star } from 'lucide-react';
import type { Square } from 'chess.js';
import { generateDeterministicHint } from '@chesslens/analysis-core';
import type { MoveClassification } from '@chesslens/shared-types';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import type { StoredGameRecord } from '@/database/db';
import { getGameById, getLatestGame } from '@/database/gameRepository';
import {
  BoardPlaybackControls,
  ChessboardPanel,
  MoveList,
  useBoardStore,
  useResponsiveBoardSize,
} from '@/features/chessboard';
import { EngineLinesPanel, EvaluationBar, nativeReviewAvailable, useEngineStore } from '@/features/evaluation';
import {
  AccuracySummaryCards,
  ClassificationBadge,
  EvaluationGraph,
  ReviewSetupCard,
  readReviewData,
  useGameReviewStore,
} from '@/features/game-review';
import { ReviewCoachCard, useCoachStore } from '@/features/ai-coach';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { cn } from '@/utils/cn';

type RightPanelTab = 'analysis' | 'review' | 'coach';

export function GameReviewPage() {
  const { gameId } = useParams();
  const [game, setGame] = useState<StoredGameRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [activeTab, setActiveTab] = useState<RightPanelTab>('analysis');
  const [showSetup, setShowSetup] = useState(false);
  const [nativeAvailable, setNativeAvailable] = useState(false);
  const { boardAreaRef, boardSize } = useResponsiveBoardSize({
    reservedWidth: 40,
    reservedHeight: 88,
  });

  const {
    loadPgn,
    orientation,
    currentPly,
    initialFen,
    mainlineMoves,
    variation,
    goToPly,
    nextMove,
    exitVariation,
    setArrows,
    getCurrentFen,
    getLastMoveSquares,
  } = useBoardStore();
  const {
    capabilities,
    status: engineStatus,
    liveLines,
    currentEval,
    analyzeFen,
    stopAnalysis,
  } = useEngineStore();
  const { hintLevel, hintFen, resetHint } = useCoachStore();
  const { preset, engineVariant, depth, analysisMode, reviewBackend, powerMode,
    setPreset, setEngineVariant, setAnalysisMode, setReviewBackend, setPowerMode } =
    useSettingsStore();
  const {
    isAnalyzing,
    progress,
    stage,
    positions,
    analyzedPlies,
    whiteAccuracy,
    blackAccuracy,
    opening,
    error: reviewError,
    notice,
    provenance,
    restored,
    hydrateFromCache,
    runFullAnalysis,
    stopFullAnalysis,
    resetReview,
  } = useGameReviewStore();

  useEffect(() => {
    const controller = new AbortController();
    if (showSetup) {
      void nativeReviewAvailable(controller.signal).then((available) => {
        if (!controller.signal.aborted) setNativeAvailable(available);
      });
    }
    return () => controller.abort();
  }, [showSetup]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    const load = async () => {
      const record = await readReviewData(gameId
        ? getGameById(Number(gameId))
        : getLatestGame());
      if (!active) return;
      if (record) {
        setGame(record);
        loadPgn(record.pgn, {
          gameId: record.id,
          orientation: record.userSide === 'b' ? 'black' : 'white',
        });
        await hydrateFromCache(record);
        if (active && useGameReviewStore.getState().analyzedPlies.length === 0) {
          setShowSetup(true);
          setActiveTab('review');
        } else if (active) {
          setShowSetup(false);
        }
      } else {
        setGame(null);
      }
      setLoading(false);
    };
    void load().catch((error: unknown) => {
      if (!active) return;
      setLoadError(error instanceof Error ? error.message : 'Unable to load this game.');
      setLoading(false);
    });
    return () => {
      active = false;
      stopAnalysis();
      resetReview();
    };
  }, [gameId, loadAttempt, loadPgn, hydrateFromCache, stopAnalysis, resetReview]);

  const currentFen = getCurrentFen();
  const activePlyAnalysis = analyzedPlies.find((p) => p.ply === currentPly);
  const isHintActive = hintLevel > 0 && hintFen === currentFen;
  const isHintHidingAnswers = isHintActive && hintLevel < 4;
  const hintOriginSquare =
    isHintActive && (hintLevel === 2 || hintLevel === 3) && currentEval?.fen === currentFen
      ? (generateDeterministicHint({ fen: currentFen, evalResult: currentEval }).pieceHint
          ?.originSquare ?? null)
      : null;

  useEffect(() => {
    if (hintFen && hintFen !== currentFen) {
      resetHint();
    }
  }, [currentFen, hintFen, resetHint]);
  const variationMove =
    variation && variation.cursorIndex >= 0
      ? (variation.moves[variation.cursorIndex] ?? null)
      : null;
  const variationAnchorPly = variation
    ? (analyzedPlies.find((p) => p.ply === variation.anchorPly) ?? null)
    : null;
  const playbackHistory = useMemo(() => ({
    initialFen,
    moves: variation
      ? [...mainlineMoves.slice(0, variation.anchorPly), ...variation.moves.slice(0, variation.cursorIndex + 1)]
          .map((move) => move.uci)
      : mainlineMoves.slice(0, currentPly).map((move) => move.uci),
  }), [initialFen, mainlineMoves, currentPly, variation]);
  const playbackBackend = provenance?.engine.source === 'native' ? 'native' : 'wasm';
  const reviewLabel = provenance
    ? `${provenance.engine.label} · ${provenance.mode === 'adaptive' ? 'Adaptive' : 'Fixed'} d=${provenance.depth} · MultiPV ${provenance.multipv}`
    : `${reviewBackend === 'native' ? 'Native Stockfish' : `Stockfish WASM ${engineVariant === 'full' ? 'Full' : 'Lite'}`} · d=${depth}`;

  useEffect(() => {
    if (!game || isAnalyzing) return;

    const atStartingSquare = currentPly === 0 && !variation;

    if (showSetup || atStartingSquare || isHintHidingAnswers) {
      setArrows([]);
      if (!showSetup) {
        void analyzeFen(currentFen, { showArrows: false, backend: playbackBackend, history: playbackHistory });
      }
      return;
    }

    if (isHintActive && hintLevel === 4) {
      const latestEval = useEngineStore.getState().currentEval;
      if (latestEval?.fen === currentFen && latestEval.bestMoveUci.length >= 4) {
        setArrows([
          {
            from: latestEval.bestMoveUci.slice(0, 2) as Square,
            to: latestEval.bestMoveUci.slice(2, 4) as Square,
            color: 'rgba(52, 211, 153, 0.92)',
          },
        ]);
        return;
      }
    }

    void analyzeFen(currentFen, { showArrows: true, backend: playbackBackend, history: playbackHistory });
  }, [
    game,
    currentFen,
    currentPly,
    playbackBackend,
    playbackHistory,
    variation,
    showSetup,
    isAnalyzing,
    isHintHidingAnswers,
    isHintActive,
    hintLevel,
    analyzeFen,
    setArrows,
  ]);

  const classificationsByPly = useMemo(() => {
    const map: Record<number, MoveClassification> = {};
    for (const p of analyzedPlies) {
      map[p.ply] = p.classification;
    }
    return map;
  }, [analyzedPlies]);

  if (loading) {
    return <p className="text-sm text-textSecondary">Loading game...</p>;
  }

  if (loadError) {
    return (
      <Card className="max-w-xl space-y-4">
        <p role="alert">Could not load the game. {loadError}</p>
        <Button onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Retry loading</Button>
      </Card>
    );
  }

  if (!game) {
    return (
      <Card className="max-w-xl space-y-4">
        <h1 className="text-xl font-semibold">No Game Selected</h1>
        <p className="text-sm text-textSecondary">
          Import a game from Chess.com, Lichess, or a PGN file to start reviewing.
        </p>
        <Link to="/import">
          <Button>Import a Game</Button>
        </Link>
      </Card>
    );
  }

  if (showSetup && !isAnalyzing) {
    return (
      <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center p-4">
        <div className="w-full max-w-2xl space-y-4">
          <div className="flex items-center justify-between px-1 text-base">
            <div className="font-semibold text-white">
              {game.whiteName}
              {game.whiteElo ? ` (${game.whiteElo})` : ''} vs {game.blackName}
              {game.blackElo ? ` (${game.blackElo})` : ''}
            </div>
            <Link to="/" className="text-textSecondary hover:text-white">
              Back
            </Link>
          </div>

          {reviewError && <p role="alert" className="text-sm text-classification-blunder">{reviewError}</p>}
          <ReviewSetupCard
            plyCount={mainlineMoves.length}
            engineVariant={engineVariant}
            preset={preset}
            analysisMode={analysisMode}
            isMultiThreaded={capabilities.activeVariant === 'wasm-mt'}
            hasExistingReview={analyzedPlies.length > 0}
            onChangeEngineVariant={setEngineVariant}
            onChangePreset={setPreset}
            onChangeAnalysisMode={setAnalysisMode}
            backend={reviewBackend}
            nativeAvailable={nativeAvailable}
            powerMode={powerMode}
            onChangeBackend={setReviewBackend}
            onChangePowerMode={setPowerMode}
            onRestore={() => void hydrateFromCache(game).then(() => {
              if (useGameReviewStore.getState().restored) setShowSetup(false);
            })}
            onStartReview={() => {
              setShowSetup(false);
              setActiveTab('review');
              void runFullAnalysis(game);
            }}
            onCancel={() => setShowSetup(false)}
          />
          {notice && <p role="status" className="text-sm text-textSecondary">{notice}</p>}
        </div>
      </div>
    );
  }

  if (isAnalyzing) {
    return (
      <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center p-4">
        <Card className="w-full max-w-2xl space-y-5 bg-[#21201d] p-6 sm:p-8">
          {/* Header & Matchup */}
          <div className="space-y-2 border-b border-borderSubtle pb-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <SearchCode className="h-5 w-5 shrink-0 text-accentPrimary" />
                <h1 className="text-lg font-bold text-white sm:text-xl">{stage ?? 'Analyzing positions'}</h1>
              </div>
              <span className="font-mono text-base font-bold text-accentPrimary tabular-nums">
                {progress}%
              </span>
            </div>
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-textPrimary">
              <span className="font-semibold">
                {game.whiteName}
                {game.whiteElo !== undefined ? ` (${game.whiteElo})` : ''}
              </span>
              <span className="text-xs text-textSecondary">vs</span>
              <span className="font-semibold">
                {game.blackName}
                {game.blackElo !== undefined ? ` (${game.blackElo})` : ''}
              </span>
            </div>
          </div>

          {/* Engine Details */}
          <div className="flex flex-wrap items-center gap-2 rounded-control border border-borderSubtle bg-[#262522] px-3.5 py-2.5 text-xs text-textSecondary">
            <span className="font-mono text-textPrimary">{reviewLabel}</span>
            {positions && provenance?.mode === 'adaptive' && (
              <span className="rounded bg-accentPrimary/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-accentSecondary">
                Pass {positions.pass}
              </span>
            )}
          </div>

          {/* Progress */}
          <div className="space-y-2.5">
            <div
              role="progressbar"
              aria-label="Game review progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
              className="h-2.5 w-full overflow-hidden rounded-full bg-[#161512]"
            >
              <div
                className="h-full bg-accentPrimary transition-all duration-200"
                style={{ width: `${progress}%` }}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-textSecondary tabular-nums">
              <span>
                {positions
                  ? `${positions.completed} of ${positions.total} positions evaluated`
                  : stage === 'Classifying moves'
                    ? 'Classifying played moves…'
                    : stage === 'Releasing engines'
                      ? 'Cleaning up engine workers…'
                      : stage === 'Saving review'
                        ? 'Saving review and puzzles locally…'
                        : 'Preparing analysis…'}
              </span>
              {notice && <span role="status" className="text-textSecondary">{notice}</span>}
            </div>
          </div>

          <div className="flex justify-end border-t border-borderSubtle pt-4">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                stopFullAnalysis();
                setShowSetup(true);
              }}
            >
              <StopIcon className="h-3.5 w-3.5" />
              <span>Cancel</span>
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  const lastMoveSquares = getLastMoveSquares();
  const activeSquareBadge =
    activePlyAnalysis && lastMoveSquares
      ? {
          square: lastMoveSquares.to,
          badge: (
            <ClassificationBadge
              classification={activePlyAnalysis.classification}
              size={Math.max(28, Math.round(boardSize * 0.044))}
            />
          ),
        }
      : null;
  const topScore =
    activePlyAnalysis?.evalAfter ??
    liveLines[0]?.score ??
    currentEval?.lines[0]?.score ??
    null;

  const topPlayer =
    orientation === 'white'
      ? { name: game.blackName, elo: game.blackElo, color: 'b' as const }
      : { name: game.whiteName, elo: game.whiteElo, color: 'w' as const };
  const bottomPlayer =
    orientation === 'white'
      ? { name: game.whiteName, elo: game.whiteElo, color: 'w' as const }
      : { name: game.blackName, elo: game.blackElo, color: 'b' as const };

  return (
    <div className="grid gap-3 lg:h-[calc(100vh-1rem)] lg:grid-cols-[minmax(0,1fr)_440px]">
      {/* Center-Left Full-Height Board Workspace */}
      <div ref={boardAreaRef} className="flex min-w-0 items-center justify-center">
        <div className="flex flex-col gap-1.5">
          {/* Top Player Banner aligned flush with chessboard */}
          <div className="flex items-center justify-between pl-10 pr-0.5 py-0.5 text-xs">
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  'inline-flex h-6 w-6 items-center justify-center rounded-[3px] border text-[11px] font-bold',
                  topPlayer.color === 'w'
                    ? 'bg-[#ffffff] text-[#262522] border-borderSubtle'
                    : 'bg-[#403d39] text-white border-[#57544f]'
                )}
              >
                {topPlayer.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="font-semibold text-white">{topPlayer.name}</span>
              {topPlayer.elo && (
                <span className="font-mono text-textSecondary">({topPlayer.elo})</span>
              )}
            </div>
            <div className="rounded-[3px] bg-[#262522] px-2.5 py-0.5 font-mono text-xs font-bold text-textSecondary">
              {game.result}
            </div>
          </div>

          {/* Winning Chances Bar flush to chessboard */}
          <div className="flex items-stretch gap-2">
            <EvaluationBar score={topScore} orientation={orientation} />
            <ChessboardPanel
              boardWidth={boardSize}
              showControlsBar={false}
              hintOriginSquare={hintOriginSquare}
              squareBadge={activeSquareBadge}
            />
          </div>

          {/* Bottom Player Banner aligned flush with chessboard */}
          <div className="flex items-center justify-between pl-10 pr-0.5 py-0.5 text-xs">
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  'inline-flex h-6 w-6 items-center justify-center rounded-[3px] border text-[11px] font-bold',
                  bottomPlayer.color === 'w'
                    ? 'bg-[#ffffff] text-[#262522] border-borderSubtle'
                    : 'bg-[#403d39] text-white border-[#57544f]'
                )}
              >
                {bottomPlayer.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="font-semibold text-white">{bottomPlayer.name}</span>
              {bottomPlayer.elo && (
                <span className="font-mono text-textSecondary">({bottomPlayer.elo})</span>
              )}
            </div>
            {whiteAccuracy !== null && blackAccuracy !== null && (
              <div className="flex items-center gap-2 font-mono text-[11px] text-textSecondary tabular-nums">
                <span>W: {whiteAccuracy.toFixed(1)}%</span>
                <span>B: {blackAccuracy.toFixed(1)}%</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Right-Hand Panel (#262522) — Exact Reference Proportions */}
      <div className="flex min-h-0 flex-col justify-between rounded-card border border-borderSubtle bg-surface overflow-hidden">
        {/* Top Header + 3-Tab Icon Bar */}
        <div className="shrink-0 bg-[#21201d] border-b border-borderSubtle">
          <div className="flex items-center justify-center gap-2 py-2 border-b border-borderSubtle/60">
            <SearchCode className="h-4 w-4 text-accentPrimary" />
            <span
              className="text-sm font-bold text-white"
              style={{ fontFamily: 'Montserrat, Inter, sans-serif' }}
            >
              Game Review
            </span>
          </div>

          <div className="grid grid-cols-3">
            {(
              [
                { id: 'analysis', label: 'Analysis', icon: Cpu },
                { id: 'review', label: 'Review', icon: Star },
                { id: 'coach', label: 'Coach', icon: Bot },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={cn(
                  'flex flex-col items-center justify-center gap-1 py-2 text-[11px] font-semibold transition-colors border-b-2',
                  activeTab === id
                    ? 'bg-[#262522] text-white border-accentPrimary'
                    : 'text-textSecondary border-transparent hover:text-white'
                )}
              >
                {id === 'review' ? (
                  <span
                    className={cn(
                      'inline-flex h-4 w-4 items-center justify-center rounded-full text-[#21201d]',
                      activeTab === 'review' ? 'bg-white' : 'bg-[#b3b1ad]'
                    )}
                  >
                    <Star className="h-2.5 w-2.5 fill-current" />
                  </span>
                ) : (
                  <Icon className="h-4 w-4" />
                )}
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Engine Status & Analyze Bar */}
        <div className="shrink-0 space-y-1.5 border-b border-borderSubtle px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-textSecondary font-mono"
              title={provenance ? `Build ${provenance.engine.build} · NNUE ${provenance.engine.network}` : undefined}>
              {restored ? 'Restored · ' : ''}{reviewLabel}
            </span>

            {isAnalyzing ? (
              <Button size="sm" variant="secondary" onClick={stopFullAnalysis}>
                <StopIcon className="h-3.5 w-3.5" />
                <span>Stop ({progress}%)</span>
              </Button>
            ) : (
              <Button
                size="sm"
                onClick={() => {
                  setShowSetup(true);
                  setActiveTab('review');
                }}
              >
                <Play className="h-3.5 w-3.5" />
                <span>{analyzedPlies.length > 0 ? 'Re-Analyze' : 'Analyze Game'}</span>
              </Button>
            )}
          </div>

          {isAnalyzing && (
            <div className="h-1 w-full overflow-hidden rounded-full bg-[#21201d]">
              <div
                className="h-full bg-accentPrimary transition-all duration-200"
                style={{ width: `${progress}%` }}
              />
            </div>
          )}

          {reviewError && (
            <div role="alert" className="space-y-2 text-sm text-classification-blunder">
              <p>{reviewError}</p>
              <Button size="sm" variant="secondary" onClick={() => setShowSetup(true)}>
                Retry review
              </Button>
            </div>
          )}
          {notice && <p role="status" className="text-xs text-textSecondary">{notice}</p>}
        </div>

        {/* Middle Content Area */}
        <div className="flex min-h-0 flex-1 flex-col p-2.5">
          {activeTab === 'analysis' && (
            <div className="flex min-h-0 flex-1 flex-col gap-2.5">
              <div className="shrink-0 space-y-2">
                {activePlyAnalysis && (
                  <div className="flex items-center justify-between gap-2 rounded-control border border-borderSubtle bg-[#21201d] px-2.5 py-1.5 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <ClassificationBadge
                        classification={activePlyAnalysis.classification}
                        showLabel
                        size={20}
                      />
                      <span className="font-mono font-semibold text-white truncate">
                        {activePlyAnalysis.moveNumber}
                        {activePlyAnalysis.side === 'w' ? '.' : '...'} {activePlyAnalysis.san}
                      </span>
                    </div>
                    {(activePlyAnalysis.classification === 'inaccuracy' ||
                      activePlyAnalysis.classification === 'mistake' ||
                      activePlyAnalysis.classification === 'blunder') &&
                      !isHintHidingAnswers && (
                      <span className="shrink-0 font-mono text-[11px] text-classification-best">
                        Best: {activePlyAnalysis.bestMoveSan}
                      </span>
                    )}
                  </div>
                )}

                <EngineLinesPanel hideLines={isHintHidingAnswers} />

                <div className="flex items-center justify-between rounded-control bg-[#21201d] px-2.5 py-1.5 text-xs border border-borderSubtle">
                  <span className="truncate text-textSecondary">
                    {opening ? `${opening.eco} ${opening.name}` : 'Opening Position'}
                  </span>
                  <span className="font-mono text-[11px] text-white shrink-0">
                    {game.whiteName} – {game.blackName}
                  </span>
                </div>
              </div>

              <MoveList
                classificationsByPly={classificationsByPly}
                renderBadge={(cls) => <ClassificationBadge classification={cls} />}
              />
            </div>
          )}

          {activeTab === 'review' && (
            <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto">
              {showSetup && !isAnalyzing ? (
                <ReviewSetupCard
                  plyCount={mainlineMoves.length}
                  engineVariant={engineVariant}
                  preset={preset}
                  analysisMode={analysisMode}
                  isMultiThreaded={capabilities.activeVariant === 'wasm-mt'}
                  hasExistingReview={analyzedPlies.length > 0}
                  onChangeEngineVariant={setEngineVariant}
                  onChangePreset={setPreset}
                  onChangeAnalysisMode={setAnalysisMode}
                  onStartReview={() => {
                    setShowSetup(false);
                    void runFullAnalysis(game);
                  }}
                  onCancel={() => setShowSetup(false)}
                />
              ) : (
                <>
                  {isAnalyzing && (
                    <Card className="bg-[#21201d] text-xs text-textSecondary">
                      Analyzing with Stockfish 19 {engineVariant === 'full' ? 'Full' : 'Lite'} (d=
                      {depth})... <strong className="text-white">{progress}%</strong>
                    </Card>
                  )}

                  <AccuracySummaryCards
                    whiteName={game.whiteName}
                    blackName={game.blackName}
                    whiteAccuracy={whiteAccuracy}
                    blackAccuracy={blackAccuracy}
                    plies={analyzedPlies}
                  />

                  <EvaluationGraph
                    plies={analyzedPlies}
                    currentPly={currentPly}
                    onSelectPly={goToPly}
                  />

                  {analyzedPlies.length === 0 && !isAnalyzing && (
                    <Card className="bg-[#21201d] text-xs text-textSecondary">
                      Click <strong>Analyze Game</strong> above to choose an engine model and start
                      your review.
                    </Card>
                  )}
                </>
              )}
            </div>
          )}

          {variationMove && activeTab !== 'coach' && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-control border border-accentSecondary/40 bg-accentSecondary/10 px-2.5 py-1.5 text-xs">
              <span className="font-mono text-white truncate">
                What If: {variationMove.moveNumber}
                {variationMove.side === 'w' ? '.' : '...'} {variationMove.san}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button size="sm" variant="secondary" onClick={() => setActiveTab('coach')}>
                  <Bot className="h-3.5 w-3.5 text-accentSecondary" />
                  <span>Ask Coach</span>
                </Button>
                <Button size="sm" variant="ghost" onClick={exitVariation}>
                  <span>Back</span>
                </Button>
              </div>
            </div>
          )}

          {activeTab === 'coach' && (
            <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto">
              {game.id !== undefined && (
                <ReviewCoachCard
                  gameId={game.id}
                  whiteName={game.whiteName}
                  blackName={game.blackName}
                  userSide={game.userSide}
                  result={game.result}
                  whiteAccuracy={whiteAccuracy}
                  blackAccuracy={blackAccuracy}
                  analyzedPlies={analyzedPlies}
                  activePly={activePlyAnalysis}
                  currentFen={currentFen}
                  variationMove={variationMove}
                  variationAnchorPly={variationAnchorPly}
                  currentEval={currentEval}
                  isEngineAnalyzing={engineStatus === 'analyzing' || engineStatus === 'initializing'}
                  isGameAnalyzing={isAnalyzing}
                  principalVariations={liveLines}
                  opening={opening}
                  onJumpToPly={goToPly}
                  onExitVariation={exitVariation}
                />
              )}
            </div>
          )}
        </div>

        {/* Docked Bottom Controls (always visible) */}
        <div className="shrink-0 space-y-1.5 border-t border-borderSubtle bg-[#21201d] p-2">
          {analyzedPlies.length > 0 && !showSetup && !isAnalyzing && (
            <div className="flex items-center gap-1.5">
              {(() => {
                const isKey = (c: MoveClassification) =>
                  c === 'brilliant' ||
                  c === 'great' ||
                  c === 'inaccuracy' ||
                  c === 'mistake' ||
                  c === 'blunder';
                const nextKey =
                  analyzedPlies.find((p) => p.ply > currentPly && isKey(p.classification)) ??
                  analyzedPlies.find((p) => isKey(p.classification));
                return nextKey ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => goToPly(nextKey.ply)}
                    title="Jump to next key moment"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-accentPrimary" />
                    <span>Key Moment</span>
                  </Button>
                ) : null;
              })()}

              <Button
                size="sm"
                className="flex-1 font-bold"
                onClick={nextMove}
                disabled={!variation && currentPly >= mainlineMoves.length}
              >
                <span>{currentPly === 0 ? 'Start Review' : 'Next'}</span>
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          )}

          <BoardPlaybackControls />
          <div className="flex items-center justify-around pt-0.5 text-xs font-semibold text-textSecondary">
            <Link to="/import" className="hover:text-white">
              + Import
            </Link>
            <Link to="/trainer" className="hover:text-white">
              Puzzles
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
